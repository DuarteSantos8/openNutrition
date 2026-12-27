// Any /chat/completions service as the photo provider: models come and go there, so what a new one
// refuses and what a retired one answers must not end in "could not be reached".
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AiProviderError, visionProvider, type AiConfig } from '@/modules/ai/providers'

const cfg = (model: string): AiConfig => ({ provider: 'openai-compatible', ollamaBaseUrl: '', ollamaModel: '', baseUrl: 'https://api.example.test/v1/', apiKey: 'sk-test', model, anthropicApiKey: '', anthropicModel: '', claudeCodeUrl: '', claudeCodeSecret: '', claudeCodeUserId: '', claudeCodeUserIds: [], thirdParty: true })
const good = () => Response.json({ choices: [{ message: { content: '{"isFood":true}' } }] })
const refusal = (status: number, message: string) => Response.json({ error: { message, type: 'invalid_request_error' } }, { status })
const noTemperature = () => refusal(400, "Unsupported value: 'temperature' does not support 0 with this model. Only the default (1) value is supported.")

function stubFetch(respond: (body: Record<string, unknown>) => Response) {
  const bodies: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    bodies.push(body)
    return respond(body)
  })
  return bodies
}
const analyze = (model: string) => visionProvider(cfg(model))!.analyze('QUJD', AbortSignal.timeout(5000))
const kindOf = (p: Promise<unknown>) => p.then(() => 'answered', (e) => (e instanceof AiProviderError ? e.kind : 'other'))

describe('an OpenAI-compatible provider', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('asks for temperature 0', async () => {
    const bodies = stubFetch(good)
    await analyze('plain-model')
    expect(bodies.map((b) => b.temperature)).toEqual([0])
  })

  it('leaves the temperature out for a model that wants its own, and remembers it', async () => {
    const bodies = stubFetch((b) => ('temperature' in b ? noTemperature() : good()))
    // two photos at once: both get their answer
    expect(await Promise.all([analyze('reasoning-model'), analyze('reasoning-model')])).toEqual(['{"isFood":true}', '{"isFood":true}'])
    expect(bodies).toHaveLength(4)
    await analyze('reasoning-model')
    expect(bodies).toHaveLength(5)
    expect(bodies[4]).not.toHaveProperty('temperature')
  })

  it('does not repeat a request refused for another reason', async () => {
    const bodies = stubFetch(() => refusal(400, 'Invalid image.'))
    expect(await kindOf(analyze('picky-model'))).toBe('bad_response')
    expect(bodies).toHaveLength(1)
  })

  it('says so when the model is gone, also when that only shows without the temperature', async () => {
    stubFetch(() => refusal(404, 'models/retired-model is not found for API version v1main'))
    expect(await kindOf(analyze('retired-model'))).toBe('model')
    stubFetch((b) => ('temperature' in b ? noTemperature() : refusal(404, 'The model `gone` does not exist')))
    expect(await kindOf(analyze('gone'))).toBe('model')
  })

  it('still calls a wrong address unreachable', async () => {
    stubFetch(() => new Response('Not Found', { status: 404 }))
    expect(await kindOf(analyze('any'))).toBe('unavailable')
  })
})
