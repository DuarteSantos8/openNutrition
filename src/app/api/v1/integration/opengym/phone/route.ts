import { applyPhoneEnvelope, envelopeSchema, MAX_ENVELOPE_BYTES } from '@/modules/integration/phoneLink'
import { disconnect } from '@/modules/integration/opengym'
import { withUser } from '@/server/api'
import { HttpError, json, route } from '@/server/http'

/** The openGym app on this phone handed over its file (SisterLink plugin): link and import it. */
export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  const text = await req.text()
  if (text.length > MAX_ENVELOPE_BYTES) throw new HttpError(413, 'too_large', 'The file from openGym is too large')
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new HttpError(400, 'invalid_envelope', 'The file from openGym is not JSON')
  }
  const parsed = envelopeSchema.safeParse(raw)
  if (!parsed.success) throw new HttpError(400, 'invalid_envelope', 'The file from openGym is not a link.v1 file')
  return json(await applyPhoneEnvelope(db, user.id, parsed.data))
})

/** Off: the link and what came from openGym go (weigh-ins with source opengym). */
export const DELETE = route(async (req) => {
  const { db, user } = await withUser(req)
  await disconnect(db, user.id, true)
  return json({ ok: true })
})
