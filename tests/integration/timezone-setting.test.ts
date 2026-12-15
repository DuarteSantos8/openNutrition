// The time zone is a setting of its own: saved through PATCH /me, checked against real zones.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { call, freshDb, signUp } from '../helpers'
import { users } from '@/db/schema'
import { subscribe as subscribeDevice } from '@/modules/push/service'
import { GET as getMe, PATCH as patchMe } from '@/app/api/v1/me/route'
import { POST as subscribeRoute } from '@/app/api/v1/push/subscribe/route'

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

describe('the time zone and push subscriptions', () => {
  const subscribe = (who: { cookie: string }, name: string, timezone: string) =>
    call(subscribeRoute, 'POST', '/x', {
      cookie: who.cookie,
      body: { subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: 'p', auth: 'a' } }, timezone },
    })
  const zone = async (who: { cookie: string }) => (await call(getMe, 'GET', '/x', { cookie: who.cookie })).json.user.settings

  it('subscribing a device keeps a chosen time zone', async () => {
    const cy = await signUp('tz-chosen')
    expect((await call(patchMe, 'PATCH', '/x', { cookie: cy.cookie, body: { settings: { timezone: 'Asia/Tokyo' } } })).status).toBe(200)
    expect((await subscribe(cy, 'cy-phone', 'Europe/Zurich')).status).toBe(201)
    expect((await zone(cy)).timezone).toBe('Asia/Tokyo')
  })

  it('subscribing still follows the device when no zone was chosen', async () => {
    const dee = await signUp('tz-device')
    await subscribe(dee, 'dee-phone', 'Europe/Zurich')
    expect((await zone(dee)).timezone).toBe('Europe/Zurich')
    await subscribe(dee, 'dee-trip', 'Asia/Tokyo')
    expect((await zone(dee)).timezone).toBe('Asia/Tokyo')
    expect(await zone(dee)).not.toHaveProperty('timezoneManual')
  })

  it('a device subscribe never overwrites a zone chosen in Settings meanwhile', async () => {
    const eli = await signUp('tz-race')
    const stale = (await h.db.select().from(users).where(eq(users.id, eli.id)))[0] // the session snapshot: no zone yet
    expect(stale.settings.timezoneManual).toBeUndefined()
    expect((await call(patchMe, 'PATCH', '/x', { cookie: eli.cookie, body: { settings: { timezone: 'Asia/Tokyo' } } })).status).toBe(200)
    await subscribeDevice(h.db, stale, { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/eli-phone', keys: { p256dh: 'p', auth: 'a' } }, timezone: 'Europe/Zurich' }, null)
    expect(await zone(eli)).toMatchObject({ timezone: 'Asia/Tokyo', timezoneManual: true })
  })
})
