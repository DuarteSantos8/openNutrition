import { describe, expect, it } from 'vitest'
import { withLanguages } from '../../local/protocol'

describe('requests in the on-phone app', () => {
  it("carry the phone's languages, so the local account is made in them", () => {
    expect(withLanguages(new Headers(), ['pt-BR', 'pt', 'en']).get('accept-language')).toBe('pt-BR,pt,en')
  })
  it('keep an Accept-Language the page set itself, and add none without languages', () => {
    expect(withLanguages(new Headers({ 'accept-language': 'de' }), ['pt-BR']).get('accept-language')).toBe('de')
    expect(withLanguages(new Headers(), []).has('accept-language')).toBe(false)
    expect(withLanguages(new Headers(), undefined).has('accept-language')).toBe(false)
  })
})
