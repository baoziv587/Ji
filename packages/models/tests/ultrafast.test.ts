// OpenRouter's ultrafast endpoints: listed as models, and sent as the model they belong to with the endpoint named.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { findModel, listModels } from '../src/models.ts'
import { models } from '../src/registry.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

const ULTRAFAST = 'openrouter/deepseek/deepseek-v4.1-flash-1214:ultrafast'
const STANDARD = 'openrouter/deepseek/deepseek-v4.1-flash-1214'

describe('ultrafast models', () => {
  it('should be listed next to the models they belong to', () => {
    // Act
    const ids = listModels('openrouter').map(m => m.id)

    // Assert
    expect(ids.filter(id => id.endsWith(':ultrafast'))).toEqual([
      'deepseek/deepseek-v4.1-flash-1214:ultrafast',
      'deepseek/deepseek-v4.1-flash-1017:ultrafast',
    ])
    expect(findModel(ULTRAFAST).thinkingLevels).toEqual(findModel(STANDARD).thinkingLevels)
  })

  it('should ask OpenRouter for the model by its own id, on the ultrafast endpoint alone', async () => {
    // Act
    const body = await requestOf(ULTRAFAST)

    // Assert
    expect(body).toMatchObject({
      model: 'deepseek/deepseek-v4.1-flash-1214',
      provider: { only: ['fireworks/ultrafast'] },
    })
  })

  it('should leave the standard model to OpenRouter to route', async () => {
    // Act
    const body = await requestOf(STANDARD)

    // Assert
    expect(body.model).toBe('deepseek/deepseek-v4.1-flash-1214')
    expect(body.provider).toBeUndefined()
  })
})

// Helpers

/** The body of the request a call of this model makes; nothing reaches the network. */
async function requestOf(spec: string): Promise<Record<string, unknown>> {
  let body: Record<string, unknown> | undefined
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    body = (await new Request(input, init).json()) as Record<string, unknown>
    return new Response('{"error":{"message":"refused"}}', { status: 400 })
  })

  const context = { messages: [{ role: 'user' as const, content: 'hi', timestamp: 0 }] }
  await models.streamSimple(findModel(spec), context, { apiKey: 'test' }).result()
  if (body === undefined) {
    throw new Error('no request was made')
  }
  return body
}
