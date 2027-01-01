// The sessions over HTTP: JSON for what a client asks and does, and Server-Sent Events for what happens, so a client
// needs nothing but an HTTP library.
//
//   GET  /api/service                               {pid, version}: which service this is, and of which code
//   POST /api/service/stop                          ends it, unless a client is connected or a session is replying
//                                                   (409)
//
//   GET  /api/events                                the list of sessions, at once and again whenever it changes
//   POST /api/mode                    {mode}        every session's mode, those opened later included: ask, auto or
//                                                   yolo
//   GET  /api/providers                             {providers}: every provider of the catalog, the detected ones
//                                                   (a key in the environment, or a login) marked as such
//   GET  /api/providers/:id/models                  {models}: the provider's chat models, with the thinking levels
//                                                   each takes
//   GET  /api/models/default                        {model, thinking, thinkingLevels}: what a new session starts on
//                                                   when it names none, and the levels that model takes
//   GET  /api/models/:model                         the same for the model, 'provider/id' (encoded), at the level the
//                                                   default's is nearest
//   PUT  /api/providers/:id/key       {key}         stores the key in ~/.ji, as /login does: {providers}
//   DELETE /api/providers/:id/key                   forgets the stored key or login, as /logout does: {providers}
//
//   POST /api/endpoints               {id?, name, baseUrl, key?, models}  adds an OpenAI-compatible endpoint, or
//                                                   changes the one of id: {providers}
//   DELETE /api/endpoints/:id                       removes it and its key: {providers}
//   POST /api/endpoints/probe         {baseUrl, key?, id?}  {models}: the ids the server lists, asked with the key,
//                                                   or else the stored key of endpoint id
//
//   GET  /api/sessions                              {sessions, defaultRoot}
//   POST /api/sessions                {root?, model?, thinking?, env?}  a new session, working in root (default:
//                                                   defaultRoot), on model, 'provider/id' (default: the service's
//                                                   --model), at one of its thinking levels (default: the service's
//                                                   --thinking, or the nearest the model takes), its commands run
//                                                   with env, {name: value} (default: the service's)
//   POST /api/sessions/:id/archive    {archived}    out of the list's way, or back
//   DELETE /api/sessions/:id                        removes it and its log from the disk; not while it replies
//   POST /api/sessions/:id/root       {root}        the folder it works in from now on, its history kept: opened
//                                                   again there if it was open; not while it replies
//
//   GET  /api/sessions/:id/state                    a session's state, as in its 'state' event
//   GET  /api/sessions/:id/events                   its events: those after Last-Event-ID (or ?after=n), then each as
//                                                   it happens; with ?run=1, each run event besides, whole, as
//                                                   {type: 'run', event} with no id, for a client that draws the run
//   POST /api/sessions/:id/messages   {text, files?, images?} starts a reply, or steers the one in progress; files are
//                                                   paths, named to the model, the pictures among them shown to one
//                                                   that sees: as images has them by path, {data, mimeType} with the
//                                                   data in base64, or else as the file is
//   POST /api/sessions/:id/commands   {line}        runs the command the line names, as the terminal does: {result:
//                                                   'ran'}, or a skill's sent as a message ('started' | 'steered')
//   POST /api/sessions/:id/questions/:q  {answers: string[][]} | {dismissed: true}
//   POST /api/sessions/:id/stop
//   POST /api/sessions/:id/mode       {mode?}       sets the session's mode; without one, switches between ask and
//                                                   auto
//   POST /api/sessions/:id/thinking   {level}
//   POST /api/sessions/:id/model      {model}       'provider/id': the model of the next reply, and of the session
//                                                   when it opens again; not while it replies
//   POST /api/sessions/:id/autocompact {at}        where the history is compacted from the next step on: tokens, as
//                                                   400000 or '400k', or 'default' for the model's own
//
// An error is {error: message} with a 4xx status.

import type { Reply } from '@ji.dev/plugin-choices'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { Mode } from '../features/permissions.ts'
import type { Picture } from './attachments.ts'
import type { LiveEvent, ServiceEvent } from './events.ts'
import type { EndpointInput } from './providers.ts'
import type { AgentService } from './service.ts'
import type { Environment, SessionHub, SessionSummary } from './sessions.ts'
import type { ServiceInfo } from './shared.ts'
import { Buffer } from 'node:buffer'
import { createServer } from 'node:http'
import process from 'node:process'
import { models } from '@ji.dev/llm'
import { DISMISSED } from '@ji.dev/plugin-choices'
import { errorMessage } from '@ji.dev/utils'
import { MODES } from '../features/permissions.ts'
import { isPicture } from './attachments.ts'
import {
  dropEndpoint,
  forgetKey,
  keepEndpoint,
  modelViews,
  probeEndpoint,
  providerViews,
  storeKey,
} from './providers.ts'
import { SessionNotFoundError } from './sessions.ts'

/** A comment line on an idle stream, so neither side takes the connection for dead. */
const HEARTBEAT_MS = 15_000

/** The most a request body may hold: a message is text, not a file. */
const MAX_BODY = 1_000_000

/** A message's may hold the pictures a client made smaller too. */
const MAX_MESSAGE_BODY = 50_000_000

export interface AgentHttpOptions {
  hub: SessionHub
  /** Where a session is made when the client names no folder. */
  defaultRoot: string
  /** Where the endpoints are kept, ~/.ji; without it, none can be added. */
  auth?: string
  /** Which code this is, for a client to tell an old service from its own (default: none). */
  version?: string
  /** Ends the service, for POST /api/service/stop; without it, it cannot be stopped that way. */
  stop?: () => void
  /** Told whether the service is in use, a client connected or a session replying, each time that may have changed. */
  inUse?: (inUse: boolean) => void
}

export function createAgentHttpServer(options: AgentHttpOptions): Server {
  const use = new ServiceUse(options.hub, options.inUse)
  return createServer((req, res) => {
    route(options, use, req, res).catch((error: unknown) => {
      if (res.headersSent) {
        res.end()
        return
      }
      sendJson(res, statusOf(error), { error: errorMessage(error) })
    })
  })
}

async function route(
  { hub, defaultRoot, auth, version, stop }: AgentHttpOptions,
  use: ServiceUse,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const method = req.method ?? 'GET'
  const noRoute = (): HttpError => new HttpError(404, `no route for ${method} ${url.pathname}`)
  const [, api, collection, id, action, question] = url.pathname.split('/')
  if (api !== 'api') {
    throw noRoute()
  }

  if (collection === 'service') {
    if (method === 'GET' && id === undefined) {
      return sendJson(res, 200, { pid: process.pid, version } satisfies ServiceInfo)
    }
    if (method === 'POST' && id === 'stop' && stop !== undefined) {
      if (use.inUse) {
        throw new HttpError(409, 'the service is in use')
      }
      // Once the answer is out: stopping closes every connection
      res.once('finish', stop)
      return sendJson(res, 200, { ok: true })
    }
    throw noRoute()
  }
  if (collection === 'events' && method === 'GET') {
    return streamList(hub, defaultRoot, use, req, res)
  }
  if (collection === 'mode' && method === 'POST') {
    const mode = (await RequestBody.read(req)).mode()
    hub.setMode(mode)
    return sendJson(res, 200, { mode })
  }
  if (collection === 'models' && method === 'GET' && id !== undefined && action === undefined) {
    const model = id === 'default' ? undefined : decodeURIComponent(id)
    return sendJson(res, 200, hub.startsOn(model))
  }
  if (collection === 'providers') {
    return routeProviders({ method, id, action, noRoute }, auth, req, res)
  }
  if (collection === 'endpoints') {
    return routeEndpoints({ method, id, action, noRoute }, auth, req, res)
  }
  if (collection !== 'sessions') {
    throw noRoute()
  }

  if (id === undefined) {
    if (method === 'GET') {
      return sendJson(res, 200, { sessions: hub.list(), defaultRoot })
    }
    const body = await RequestBody.read(req)
    return sendJson(
      res,
      200,
      hub.create(body.stringOr('root', defaultRoot), {
        model: body.optional('model'),
        thinking: body.optional('thinking'),
        env: body.env(),
      }),
    )
  }

  const sessionId = decodeURIComponent(id)
  if (method === 'GET' && action === 'state') {
    return sendJson(res, 200, hub.session(sessionId).state())
  }
  if (method === 'GET' && action === 'events') {
    const after = Number(req.headers['last-event-id'] ?? url.searchParams.get('after') ?? 0)
    const from = { after: Number.isFinite(after) ? after : 0, run: url.searchParams.get('run') === '1' }
    return streamSession(hub.session(sessionId), from, use, req, res)
  }
  if (method === 'DELETE' && action === undefined) {
    hub.delete(sessionId)
    return sendJson(res, 200, { ok: true })
  }
  if (method !== 'POST') {
    throw noRoute()
  }

  const body = await RequestBody.read(req, action === 'messages' ? MAX_MESSAGE_BODY : MAX_BODY)
  if (action === 'archive') {
    return sendJson(res, 200, hub.archive(sessionId, body.get('archived') !== false))
  }
  if (action === 'root') {
    return sendJson(res, 200, hub.setRoot(sessionId, body.string('root')))
  }

  const service = hub.session(sessionId)
  switch (action) {
    case 'messages': {
      const text = body.string('text').trim()
      const files = body.strings('files')
      if (text === '' && files.length === 0) {
        throw new HttpError(400, 'the message is empty')
      }
      return sendJson(res, 200, { result: await service.send(text, files, body.pictures('images')) })
    }
    case 'commands':
      return sendJson(res, 200, { result: await service.command(body.string('line').trim()) })
    case 'questions':
      if (question === undefined || !service.answer(decodeURIComponent(question), body.reply())) {
        throw new HttpError(404, `no question ${question} waits for an answer`)
      }
      return sendJson(res, 200, { ok: true })
    case 'stop':
      service.stop()
      return sendJson(res, 200, { ok: true })
    case 'mode':
      if (body.get('mode') === undefined) {
        service.switchMode()
      } else {
        service.setMode(body.mode())
      }
      return sendJson(res, 200, service.state())
    case 'thinking':
      service.think(body.string('level'))
      return sendJson(res, 200, service.state())
    case 'model':
      service.useModel(body.string('model'))
      return sendJson(res, 200, service.state())
    case 'autocompact': {
      const at = body.get('at')
      service.autocompact(typeof at === 'number' ? String(at) : body.string('at'))
      return sendJson(res, 200, service.state())
    }
    default:
      throw noRoute()
  }
}

/** A request's method, and its path's parts after /api/<collection>. */
interface Target {
  method: string
  id?: string
  action?: string
  noRoute: () => HttpError
}

/** /api/providers: the list, a provider's models, and its key stored or forgotten. */
async function routeProviders(
  { method, id, action, noRoute }: Target,
  auth: string | undefined,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (id === undefined && method === 'GET') {
    return sendProviders(res, auth)
  }

  const provider = decodeURIComponent(id ?? '')
  if (models.getProvider(provider) === undefined) {
    throw new HttpError(404, `no provider ${provider}`)
  }
  if (action === 'models' && method === 'GET') {
    return sendJson(res, 200, { models: modelViews(provider) })
  }
  if (action === 'key' && method === 'PUT') {
    await storeKey(provider, (await RequestBody.read(req)).string('key'))
    return sendProviders(res, auth)
  }
  if (action === 'key' && method === 'DELETE') {
    await forgetKey(provider)
    return sendProviders(res, auth)
  }
  throw noRoute()
}

/** /api/endpoints: one added, changed or removed, and the models a server lists. */
async function routeEndpoints(
  { method, id, noRoute }: Target,
  auth: string | undefined,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (auth === undefined) {
    throw new HttpError(404, 'this service keeps no endpoints')
  }
  if (method === 'DELETE' && id !== undefined) {
    await dropEndpoint(auth, decodeURIComponent(id))
    return sendProviders(res, auth)
  }
  if (method !== 'POST') {
    throw noRoute()
  }

  const body = await RequestBody.read(req)
  if (id === 'probe') {
    const found = await probeEndpoint(body.string('baseUrl'), body.optional('key'), body.optional('id'))
    return sendJson(res, 200, { models: found })
  }
  if (id !== undefined) {
    throw noRoute()
  }
  await keepEndpoint(auth, body.endpoint())
  return sendProviders(res, auth)
}

/** What a change of the providers answers with: all of them as it leaves them. */
async function sendProviders(res: ServerResponse, auth: string | undefined): Promise<void> {
  sendJson(res, 200, { providers: await providerViews(auth) })
}

/** The list, then the list again whenever it changes, until the client hangs up. */
function streamList(
  hub: SessionHub,
  defaultRoot: string,
  use: ServiceUse,
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const stream = new EventStream(res)
  const send = (sessions: SessionSummary[]): void => stream.send({ type: 'sessions', sessions, defaultRoot })

  send(hub.list())
  stream.keepOpen(req, [hub.subscribe(send), use.opened()])
}

/** The events the client missed, then each as it happens, the run events too when it asks, until it hangs up. */
function streamSession(
  service: AgentService,
  { after, run }: { after: number; run: boolean },
  use: ServiceUse,
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const stream = new EventStream(res)
  const send = (e: ServiceEvent): void => stream.send(e, e.seq)

  service.eventsAfter(after).forEach(send)
  const stops = [service.subscribe(send), use.opened()]
  if (run) {
    stops.push(service.watch((event: LiveEvent) => stream.send({ type: 'run', event })))
  }
  stream.keepOpen(req, stops)
}

/** Whether the service is in use: a client connected, by an event stream, or a session replying. */
class ServiceUse {
  private streams = 0
  private readonly hub: SessionHub
  private readonly told: ((inUse: boolean) => void) | undefined

  constructor(hub: SessionHub, told?: (inUse: boolean) => void) {
    this.hub = hub
    this.told = told
    if (told !== undefined) {
      // A reply that starts or ends
      hub.subscribe(() => this.tell())
    }
  }

  get inUse(): boolean {
    return this.streams > 0 || this.hub.replying()
  }

  /** One more stream is open; returns what closes it. */
  opened(): () => void {
    this.streams++
    this.tell()
    return () => {
      this.streams--
      this.tell()
    }
  }

  private tell(): void {
    this.told?.(this.inUse)
  }
}

class HttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function statusOf(error: unknown): number {
  if (error instanceof HttpError) {
    return error.status
  }
  if (error instanceof SessionNotFoundError) {
    return 404
  }
  return 400
}

/** A request's JSON body, its fields read as a route needs them: a body that is not an object has none. */
class RequestBody {
  private readonly fields: Record<string, unknown>

  private constructor(fields: Record<string, unknown>) {
    this.fields = fields
  }

  static async read(req: IncomingMessage, limit = MAX_BODY): Promise<RequestBody> {
    let size = 0
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      size += (chunk as Buffer).length
      if (size > limit) {
        throw new HttpError(413, 'the request body is too large')
      }
      chunks.push(chunk as Buffer)
    }

    const text = Buffer.concat(chunks).toString('utf8')
    if (text.trim() === '') {
      return new RequestBody({})
    }

    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      throw new HttpError(400, 'the request body is not JSON')
    }

    return new RequestBody(isRecord(value) ? value : {})
  }

  get(name: string): unknown {
    return this.fields[name]
  }

  /** The pictures of a field that has them by path. */
  pictures(name: string): Map<string, Picture> {
    const value = this.fields[name] ?? {}
    if (!isRecord(value)) {
      throw new HttpError(400, `${name} is not an object`)
    }
    return new Map(
      Object.entries(value).map(([path, picture]) => {
        if (!isRecord(picture) || !isPicture(picture)) {
          throw new HttpError(400, `the picture of ${path} is not one a model takes`)
        }
        return [path, { data: picture.data, mimeType: picture.mimeType }]
      }),
    )
  }

  string(name: string): string {
    const value = this.fields[name]
    if (typeof value !== 'string') {
      throw new HttpError(400, `"${name}" must be a string`)
    }
    return value
  }

  /** The field when it is a string with something in it; `fallback` otherwise. */
  stringOr(name: string, fallback: string): string {
    return this.optional(name) ?? fallback
  }

  /** The field as a list of strings, empty when it is not there. */
  strings(name: string): string[] {
    const value = this.fields[name] ?? []
    if (!Array.isArray(value) || !value.every(v => typeof v === 'string')) {
      throw new HttpError(400, `"${name}" must be a list of strings`)
    }
    return value
  }

  /** The field when it is a string with something in it. */
  optional(name: string): string | undefined {
    const value = this.fields[name]
    return typeof value === 'string' && value !== '' ? value : undefined
  }

  endpoint(): EndpointInput {
    const { models } = this.fields
    if (!Array.isArray(models) || !models.every(m => isRecord(m) && typeof m.id === 'string')) {
      throw new HttpError(400, '"models" must be a list of {id, contextWindow?, reasoning?}')
    }
    return {
      id: this.optional('id'),
      name: this.string('name'),
      baseUrl: this.string('baseUrl'),
      key: this.optional('key'),
      models: models.map(m => ({
        id: m.id as string,
        contextWindow: typeof m.contextWindow === 'number' ? m.contextWindow : undefined,
        reasoning: m.reasoning === true,
      })),
    }
  }

  /** The variables a session's commands run with; none when the field is missing. */
  env(): Environment | undefined {
    const { env } = this.fields
    if (env === undefined) {
      return undefined
    }
    if (!isRecord(env) || !Object.values(env).every(v => typeof v === 'string')) {
      throw new HttpError(400, '"env" must be {name: value}, every value a string')
    }
    return env as Environment
  }

  mode(): Mode {
    const mode = MODES.find(m => m === this.fields.mode)
    if (mode === undefined) {
      throw new HttpError(400, '"mode" must be ask, auto or yolo')
    }
    return mode
  }

  reply(): Reply {
    if (this.fields.dismissed === true) {
      return DISMISSED
    }

    const { answers } = this.fields
    if (!Array.isArray(answers) || !answers.every(a => Array.isArray(a) && a.every(v => typeof v === 'string'))) {
      throw new HttpError(400, 'an answer is {answers: string[][]} or {dismissed: true}')
    }
    return answers as string[][]
  }
}

/** A Server-Sent Events response: open from the start, so a client knows it is connected with nothing to read yet. */
class EventStream {
  private readonly res: ServerResponse

  constructor(res: ServerResponse) {
    this.res = res
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    })
    res.flushHeaders()
  }

  /** `id` is what the client sends back as Last-Event-ID when it connects again. */
  send(data: unknown, id?: number): void {
    const head = id === undefined ? '' : `id: ${id}\n`
    this.res.write(`${head}data: ${JSON.stringify(data, jsonSafe)}\n\n`)
  }

  /** Beats while the client is connected; once it hangs up, calls `stops`. */
  keepOpen(req: IncomingMessage, stops: (() => void)[]): void {
    const heartbeat = setInterval(() => this.res.write(': ping\n\n'), HEARTBEAT_MS)
    req.on('close', () => {
      clearInterval(heartbeat)
      stops.forEach(stop => stop())
    })
  }
}

/** An error as a client reads it, as a log keeps it: its name, its message, and its kind when it has one. */
function jsonSafe(_key: string, value: unknown): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, ...('kind' in value ? { kind: value.kind } : {}) }
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}
