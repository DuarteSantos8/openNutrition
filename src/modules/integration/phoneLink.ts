// openGym and openNutrition on one phone, no server (docs/integration-opengym.md, "On this phone").
// The two apps hand each other a small JSON file through the SisterLink plugin (Android: a content
// provider only the other app may read; iPhone: an App Group). openNutrition offers it in the
// on-phone mode only. The envelope is `duartesantos.link.v1`; its payload is exactly what each side
// already reads from the other's server, so nothing downstream changes:
//   openGym -> openNutrition: openGym's state, the shape of its /api/data (applyOpenGymState)
//   openNutrition -> openGym: opennutrition.summary.v1 (summaryV1)
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { opengymLinks } from '@/db/schema'
import { HttpError } from '@/server/http'
import type { User } from '@/server/session'
import { applyOpenGymState, status, type Remote } from './opengym'
import { summaryV1 } from './service'

export const PHONE_BASE = 'phone:'
export const LINK_SCHEMA = 'duartesantos.link.v1'
export const PHONE_DAYS = 90
/** a file larger than this is refused (90 days of workouts is far below it) */
export const MAX_ENVELOPE_BYTES = 2 * 1024 * 1024

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
export const envelopeSchema = z.object({
  schema: z.literal(LINK_SCHEMA),
  app: z.literal('opengym'),
  appVersion: z.string().max(40),
  generatedAt: z.iso.datetime({ offset: true }),
  range: z.object({ from: day, to: day }),
  payload: z.object({ state: z.record(z.string(), z.unknown()).nullable() }).passthrough(),
})
export type Envelope = z.infer<typeof envelopeSchema>

/** Refuses a file from the future (a wrong clock, or a replayed file that claims to be newer). */
export function checkEnvelope(e: Envelope, now = new Date()) {
  if (Date.parse(e.generatedAt) > now.getTime() + 5 * 60_000) throw new HttpError(400, 'invalid_envelope', 'The file is dated in the future')
}

/** Takes openGym's file: links (or replaces a server link) and imports it like a server sync. */
export async function applyPhoneEnvelope(db: Db, userId: string, e: Envelope, now = new Date()) {
  checkEnvelope(e, now)
  const values = { userId, baseUrl: PHONE_BASE, token: '', remoteName: null, lastError: null }
  await db.insert(opengymLinks).values({ ...values, lastSyncAt: null, imported: 0 }).onConflictDoUpdate({ target: opengymLinks.userId, set: values })
  const r = await applyOpenGymState(db, userId, { state: e.payload.state as Remote['state'] })
  return { ...(await status(db, userId)), ...r }
}

/** What this phone's openGym gets: the last 90 days as summary.v1. */
export async function phoneSummary(db: Db, user: User, now = new Date()) {
  const to = now.toISOString().slice(0, 10)
  const from = new Date(now.getTime() - (PHONE_DAYS - 1) * 86_400_000).toISOString().slice(0, 10)
  return { schema: LINK_SCHEMA, app: 'opennutrition', generatedAt: now.toISOString(), range: { from, to }, payload: await summaryV1(db, user, from, to) }
}

export async function isPhoneLinked(db: Db, userId: string) {
  const [l] = await db.select({ baseUrl: opengymLinks.baseUrl }).from(opengymLinks).where(eq(opengymLinks.userId, userId))
  return l?.baseUrl === PHONE_BASE
}
