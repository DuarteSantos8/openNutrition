// openGym and openNutrition on one phone: openGym's file in, the summary out, off removes it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { DELETE as off, POST as handOver } from '@/app/api/v1/integration/opengym/phone/route'
import { GET as summary } from '@/app/api/v1/integration/opengym/phone/summary/route'
import { GET as weights } from '@/app/api/v1/body-weights/route'
import { GET as linkStatus } from '@/app/api/v1/integration/opengym/route'

let h: Awaited<ReturnType<typeof freshDb>>
let u: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  u = await signUp('phone')
})
afterAll(async () => h.close())

const today = new Date().toISOString().slice(0, 10)
const envelope = (over: Record<string, unknown> = {}) => ({
  schema: 'duartesantos.link.v1',
  app: 'opengym',
  appVersion: '1.4.7',
  generatedAt: new Date().toISOString(),
  range: { from: today, to: today },
  payload: { state: { unit: 'kg', bodyweight: [{ d: today, w: 81.4 }], workouts: [{ d: today, name: 'Push', start: Date.now() - 3600e3, end: Date.now(), entries: [{ id: 'bench', sets: [{ done: true, w: 80, r: 5 }] }] }] } },
  ...over,
})

describe('phone link', () => {
  it('takes openGym\'s file: weigh-ins and workouts arrive, the link says phone', async () => {
    const r = await call(handOver, 'POST', '/api/v1/integration/opengym/phone', { cookie: u.cookie, body: envelope() })
    expect(r.status).toBe(200)
    expect(r.json.linked).toBe(true)
    expect(r.json.baseUrl).toBe('phone:')
    const w = await call(weights, 'GET', `/api/v1/body-weights?from=${today}&to=${today}`, { cookie: u.cookie })
    expect(JSON.stringify(w.json)).toContain('81.4')
    const s = await call(linkStatus, 'GET', '/api/v1/integration/opengym', { cookie: u.cookie })
    expect(s.json.baseUrl).toBe('phone:')
  })
  it('refuses a wrong schema, a wrong app and a file from the future', async () => {
    expect((await call(handOver, 'POST', '/api/v1/integration/opengym/phone', { cookie: u.cookie, body: envelope({ schema: 'x' }) })).status).toBe(400)
    expect((await call(handOver, 'POST', '/api/v1/integration/opengym/phone', { cookie: u.cookie, body: envelope({ app: 'opennutrition' }) })).status).toBe(400)
    expect((await call(handOver, 'POST', '/api/v1/integration/opengym/phone', { cookie: u.cookie, body: envelope({ generatedAt: new Date(Date.now() + 3600e3).toISOString() }) })).status).toBe(400)
  })
  it('hands out the last 90 days as summary.v1 in a link.v1 envelope', async () => {
    const r = await call(summary, 'GET', '/api/v1/integration/opengym/phone/summary', { cookie: u.cookie })
    expect(r.json.schema).toBe('duartesantos.link.v1')
    expect(r.json.app).toBe('opennutrition')
    expect(r.json.payload.schema).toBe('opennutrition.summary.v1')
  })
  it('off removes the link and the weigh-ins from openGym', async () => {
    expect((await call(off, 'DELETE', '/api/v1/integration/opengym/phone', { cookie: u.cookie })).status).toBe(200)
    const w = await call(weights, 'GET', `/api/v1/body-weights?from=${today}&to=${today}`, { cookie: u.cookie })
    expect(JSON.stringify(w.json)).not.toContain('81.4')
  })
})
