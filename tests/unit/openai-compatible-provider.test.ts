// An OpenAI-compatible server as the photo provider: the answer's text, whether it comes as a
// string or as a list of parts (Mistral's reasoning models put their thinking first).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AiProviderError, messageText, visionProvider, type AiConfig } from '@/modules/ai/providers'
import { parseAnalysis } from '@/modules/ai/schema'

const cfg: AiConfig = { provider: 'openai-compatible', ollamaBaseUrl: '', ollamaModel: '', baseUrl: 'https://api.example.test/v1', apiKey: 'sk-test', model: 'vision-1', anthropicApiKey: '', anthropicModel: '', claudeCodeUrl: '', claudeCodeSecret: '', claudeCodeUserId: '', claudeCodeUserIds: [], thirdParty: true }

const answer = { isFood: true, foods: [{ name: 'banana', label: 'Banane', searchTerms: ['bananas raw'], estimatedGrams: 110, portionDescription: null, confidence: 'high', notes: null }], uncertainties: [] }

function reply(content: unknown) {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] }), { status: 200, headers: { 'content-type': 'application/json' } }))
}

afterEach(() => vi.unstubAllGlobals())

describe('OpenAI-compatible photo provider', () => {
  it('reads an answer sent as a string', async () => {
    reply(JSON.stringify(answer))
    const out = await visionProvider(cfg)!.analyze('aGk=', new AbortController().signal, 'de')
    expect(parseAnalysis(out).foods[0].name).toBe('banana')
  })

  it('reads an answer sent as parts, leaving the thinking out', async () => {
    reply([
      { type: 'thinking', thinking: [{ type: 'text', text: 'A banana, probably one medium one.' }] },
      { type: 'text', text: JSON.stringify(answer) },
    ])
    const out = await visionProvider(cfg)!.analyze('aGk=', new AbortController().signal, 'de')
    expect(parseAnalysis(out).foods[0]).toMatchObject({ name: 'banana', label: 'Banane', estimatedGrams: 110 })
  })

  it('joins an answer split over several text parts', () => {
    const s = JSON.stringify(answer)
    expect(messageText([{ type: 'text', text: s.slice(0, 20) }, { type: 'text', text: s.slice(20) }])).toBe(s)
  })

  it('an answer with no text in it is a bad response', async () => {
    reply([{ type: 'thinking', thinking: [{ type: 'text', text: 'Hmm.' }] }])
    await expect(visionProvider(cfg)!.analyze('aGk=', new AbortController().signal)).rejects.toMatchObject({ kind: 'bad_response' })
    reply(null)
    await expect(visionProvider(cfg)!.analyze('aGk=', new AbortController().signal)).rejects.toBeInstanceOf(AiProviderError)
  })
})
