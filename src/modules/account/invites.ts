// Invite codes: how one more person gets an account on a server whose registration is closed.
// A code works once, for a few days. The database keeps only its SHA-256.
import { createHash, randomInt } from 'node:crypto'
import { z } from 'zod'
import type { Db } from '@/db'
import { repos } from '@/db/store'
import { HttpError, notFound } from '@/server/http'

/** No 0/O, 1/I/L or U: nothing to mix up when someone reads the code out loud. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'
const CODE_LENGTH = 12
export const INVITE_DAYS_DEFAULT = 7
export const MAX_OPEN_INVITES = 50

const hash = (code: string) => createHash('sha256').update(code).digest('hex')

/** What someone typed or pasted, as the bare code: upper case, no dashes or spaces. */
export function normalizeInvite(v: unknown): string {
  return (typeof v === 'string' ? v : '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 64)
}

/** ABCD-EFGH-JKMN: 12 characters from 30, about 59 bits. Sign-ups are rate limited on top. */
export function newInviteCode(): string {
  let s = ''
  for (let i = 0; i < CODE_LENGTH; i++) s += ALPHABET[randomInt(ALPHABET.length)]
  return s.replace(/(.{4})(?=.)/g, '$1-')
}

export const inviteSchema = z.object({
  note: z.string().trim().max(60).optional(),
  days: z.number().int().min(1).max(30).default(INVITE_DAYS_DEFAULT),
})

/** A new code. This is the only time it exists in plain text: show it once. */
export async function createInvite(db: Db, adminId: string | null, input: z.infer<typeof inviteSchema>, now = new Date()) {
  const account = repos(db).account
  if ((await account.openInviteCount(now)) >= MAX_OPEN_INVITES) throw new HttpError(409, 'too_many_invites', 'There are too many open invites. Remove some first.')
  const code = newInviteCode()
  const expiresAt = new Date(now.getTime() + input.days * 86_400_000)
  const row = await account.createInvite({ codeHash: hash(normalizeInvite(code)), note: input.note || null, createdBy: adminId, expiresAt })
  return { id: row.id, code, note: input.note || null, expiresAt }
}

/** Open invites first, then the ones that were used (and by whom). Never the codes. */
export async function listInvites(db: Db, now = new Date()) {
  const rows = await repos(db).account.listInvites()
  return rows
    .map((r) => ({ ...r, state: r.usedAt ? ('used' as const) : r.expiresAt <= now ? ('expired' as const) : ('open' as const) }))
    .filter((r) => r.state !== 'expired')
}

/** Take back an invite nobody used yet. A used one stays as a record of who came in with it. */
export async function revokeInvite(db: Db, id: string) {
  if (!(await repos(db).account.revokeInvite(id))) throw notFound('invite')
}

const bad = () => new HttpError(403, 'invite_invalid', 'This invite code does not work. It may be used up or too old.')

/** Is this code good right now? Throws otherwise. Does not use it up. */
export async function checkInvite(db: Db, code: unknown, now = new Date()): Promise<void> {
  const c = normalizeInvite(code)
  if (c.length !== CODE_LENGTH) throw bad()
  if (!(await repos(db).account.inviteUsable(hash(c), now))) throw bad()
}

/**
 * Use the code up. One UPDATE decides, so two sign-ups racing for the same code cannot both win.
 * Call it inside the transaction that creates the account: if that fails, the code is free again.
 */
export async function claimInvite(db: Db, code: unknown, now = new Date()): Promise<string> {
  const c = normalizeInvite(code)
  if (c.length !== CODE_LENGTH) throw bad()
  const id = await repos(db).account.claimInvite(hash(c), now)
  if (!id) throw bad()
  return id
}
