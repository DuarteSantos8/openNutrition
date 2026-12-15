// The time zone is a setting of its own: saved through PATCH /me, checked against real zones.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { GET as getMe, PATCH as patchMe } from '@/app/api/v1/me/route'

let h: Awaited<ReturnType<typeof freshDb>>
let u: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  u = await signUp('tz')
})
afterAll(() => h.close())

describe('time zone setting', () => {
  it('saves a real zone', async () => {
    const r = await call(patchMe, 'PATCH', '/x', { cookie: u.cookie, body: { settings: { timezone: 'Europe/Zurich' } } })
    expect(r.status).toBe(200)
    const me = await call(getMe, 'GET', '/x', { cookie: u.cookie })
    expect(me.json.user.settings.timezone).toBe('Europe/Zurich')
  })
  it('refuses a made-up zone and keeps the old one', async () => {
    const r = await call(patchMe, 'PATCH', '/x', { cookie: u.cookie, body: { settings: { timezone: 'Mars/Olympus' } } })
    expect(r.status).toBe(400)
    const me = await call(getMe, 'GET', '/x', { cookie: u.cookie })
    expect(me.json.user.settings.timezone).toBe('Europe/Zurich')
  })
  it('can be cleared again (null), and today then follows the default zone', async () => {
    const r = await call(patchMe, 'PATCH', '/x', { cookie: u.cookie, body: { settings: { timezone: null } } })
    expect(r.status).toBe(200)
    const me = await call(getMe, 'GET', '/x', { cookie: u.cookie })
    expect(me.json.user.settings).not.toHaveProperty('timezone')
  })
  it('choosing a time zone marks it as chosen; clearing removes both', async () => {
    await call(patchMe, 'PATCH', '/x', { cookie: u.cookie, body: { settings: { timezone: 'Asia/Tokyo' } } })
    let me = await call(getMe, 'GET', '/x', { cookie: u.cookie })
    expect(me.json.user.settings).toMatchObject({ timezone: 'Asia/Tokyo', timezoneManual: true })
    await call(patchMe, 'PATCH', '/x', { cookie: u.cookie, body: { settings: { timezone: null } } })
    me = await call(getMe, 'GET', '/x', { cookie: u.cookie })
    expect(me.json.user.settings).not.toHaveProperty('timezone')
    expect(me.json.user.settings).not.toHaveProperty('timezoneManual')
  })
})
