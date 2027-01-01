// OpenRouter's ultrafast endpoints, as models of their own. OpenRouter lists no such model: the speed is an endpoint of
// an ordinary one, and its router never picks it unless the request names it.

import type { Api, Model, Provider } from '@earendil-works/pi-ai'

interface UltrafastEndpoint {
  /** The OpenRouter model it serves. */
  model: string
  endpoint: string
  /** Dollars per million tokens. The catalog's price is that of the model's cheapest endpoint. */
  cost: Model<Api>['cost']
}

/** From https://openrouter.ai/api/v1/models/<model>/endpoints, those with the service tier "ultrafast". */
const ENDPOINTS: readonly UltrafastEndpoint[] = [
  {
    model: 'deepseek/deepseek-v4.1-flash-1214',
    endpoint: 'fireworks/ultrafast',
    cost: { input: 0.375, output: 1.5, cacheRead: 0.0075, cacheWrite: 0 },
  },
  {
    model: 'deepseek/deepseek-v4.1-flash-1017',
    endpoint: 'fireworks/ultrafast',
    cost: { input: 1.2, output: 4.8, cacheRead: 0.024, cacheWrite: 0 },
  },
]

/**
 * OpenRouter refuses a request whose longest possible reply the balance cannot pay for. At these prices the model's own
 * limit, 943k tokens, would take dollars in the account to say hello.
 */
const MAX_TOKENS = 131_072

const SUFFIX = ':ultrafast'

/** OpenRouter's provider with "<model>:ultrafast" added for each endpoint whose model the catalog has. */
export function withUltrafast(provider: Provider): Provider {
  const added = ENDPOINTS.flatMap(endpoint => {
    const base = provider.getModels().find(m => m.id === endpoint.model)
    return base === undefined ? [] : [ultrafastModel(base, endpoint)]
  })
  const ids = new Set(added.map(m => m.id))

  // The suffix is ours: OpenRouter knows the model by its own id, and the endpoint by the routing in `compat`
  const sent = <T extends Api>(model: Model<T>): Model<T> =>
    ids.has(model.id) ? { ...model, id: model.id.slice(0, -SUFFIX.length) } : model

  return {
    ...provider,
    getModels: () => [...provider.getModels(), ...added],
    getAllModels: () => [...(provider.getAllModels?.() ?? provider.getModels()), ...added],
    stream: (model, context, options) => provider.stream(sent(model), context, options),
    streamSimple: (model, context, options) => provider.streamSimple(sent(model), context, options),
  }
}

function ultrafastModel(base: Model<Api>, { endpoint, cost }: UltrafastEndpoint): Model<Api> {
  return {
    ...base,
    id: `${base.id}${SUFFIX}`,
    name: `${base.name} (Ultra Fast)`,
    cost,
    maxTokens: Math.min(MAX_TOKENS, base.maxTokens),
    // `only`, so a busy endpoint fails instead of answering at the standard speed
    compat: { ...base.compat, openRouterRouting: { only: [endpoint] } },
  }
}
