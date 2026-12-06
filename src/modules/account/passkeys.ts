// Passkeys, the way openGym does them: discoverable credentials, so signing in is one tap and no
// email to type; a new account can start with a passkey and no password at all. Passwords stay as
// the fallback for older accounts and for browsers without passkeys.
//
// The relying party is the host in APP_URL unless RP_ID says otherwise: an operator who runs
// openGym and openNutrition under one domain can set RP_ID to that domain on both.
import { randomBytes } from 'node:crypto'
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import { z } from 'zod'
import type { Db } from '@/db'
import { repos } from '@/db/store'
import { config } from '@/server/config'
import { HttpError } from '@/server/http'
import type { User } from '@/server/session'
import { LOCALE_IDS, type Locale } from '@/i18n/locales'
import { registrationGate } from './service'

export const MAX_PASSKEYS = 20
const CHALLENGE_TTL = 5 * 60_000
const MAX_CHALLENGES = 2000

export function relyingParty(): { rpID: string; origin: string; rpName: string } {
  const c = config()
  const url = new URL(c.APP_URL)
  return { rpID: c.RP_ID || url.hostname, origin: url.origin, rpName: 'openNutrition' }
}

// ------------------------------------------------------------- challenges --
// One process serves the app, so challenges live in memory: short-lived, used once.

type Challenge =
  | { kind: 'login'; challenge: string; exp: number }
  | { kind: 'register'; challenge: string; exp: number; userId: string; email: string; displayName: string; locale?: Locale; invite?: string }
  | { kind: 'add'; challenge: string; exp: number; userId: string }

const challenges = new Map<string, Challenge>()
type NewChallenge = Challenge extends infer C ? (C extends Challenge ? Omit<C, 'exp'> : never) : never

function putChallenge(c: NewChallenge): string {
  const now = Date.now()
  for (const [k, v] of challenges) if (v.exp < now) challenges.delete(k)
  // an anonymous route hands these out: cap them so nobody can fill the memory
  while (challenges.size >= MAX_CHALLENGES) challenges.delete(challenges.keys().next().value!)
  const cid = randomBytes(16).toString('base64url')
  challenges.set(cid, { ...c, exp: now + CHALLENGE_TTL } as Challenge)
  return cid
}

function takeChallenge<K extends Challenge['kind']>(cid: unknown, kind: K): Extract<Challenge, { kind: K }> {
  const c = typeof cid === 'string' ? challenges.get(cid) : undefined
  if (typeof cid === 'string') challenges.delete(cid)
  if (!c || c.kind !== kind || c.exp < Date.now()) throw new HttpError(400, 'challenge_expired', 'That took too long, please try again')
  return c as Extract<Challenge, { kind: K }>
}

/** Tests only. */
export function clearChallenges() {
  challenges.clear()
}

// ------------------------------------------------------------------ schemas --

const credential = z.looseObject({ id: z.string().min(1).max(1024), type: z.literal('public-key') })
export const ceremonySchema = z.object({ cid: z.string().max(64), credential })
export const addPasskeySchema = ceremonySchema.extend({ name: z.string().max(200).optional() })
export const passkeySignupSchema = z.object({
  email: z.email().max(254).transform((e) => e.trim().toLowerCase()),
  displayName: z.string().trim().min(1).max(60),
  locale: z.enum(LOCALE_IDS).optional(),
  invite: z.string().max(64).optional(),
})
export const renameSchema = z.object({ name: z.string().max(200) })

/** A name someone typed: control and invisible format characters out, whitespace folded, capped. */
export function passkeyName(v: unknown): string | null {
  const s = (typeof v === 'string' ? v : '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/(?![‌‍])\p{Cf}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
  return s || null
}

const transportsOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.length <= 16).slice(0, 8) : [])

// --------------------------------------------------------------- sign-up --

export async function signupOptions(db: Db, input: z.infer<typeof passkeySignupSchema>) {
  // checked here so nobody makes a passkey for nothing; the code is used up when the account is made
  await registrationGate(db, input.invite)
  if (await repos(db).account.byEmail(input.email)) throw new HttpError(409, 'email_taken', 'An account with this email already exists')
  const rp = relyingParty()
  const userId = crypto.randomUUID()
  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userID: new TextEncoder().encode(userId),
    userName: input.email,
    userDisplayName: input.displayName,
    attestationType: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
  })
  const cid = putChallenge({ kind: 'register', challenge: options.challenge, userId, email: input.email, displayName: input.displayName, locale: input.locale, invite: input.invite })
  return { cid, options }
}

/** Verifies the new passkey; the caller creates the account with `userId` and then stores it. */
export async function signupVerify(input: z.infer<typeof ceremonySchema>) {
  const c = takeChallenge(input.cid, 'register')
  const cred = await verifyNew(input.credential as unknown as RegistrationResponseJSON, c.challenge)
  return { pending: c, cred }
}

// ----------------------------------------------------------------- sign-in --

export async function loginOptions() {
  const options = await generateAuthenticationOptions({ rpID: relyingParty().rpID, userVerification: 'preferred', allowCredentials: [] })
  return { cid: putChallenge({ kind: 'login', challenge: options.challenge }), options }
}

/** A passkey assertion: who it belongs to, after checking signature, challenge, origin and counter. */
export async function loginVerify(db: Db, input: z.infer<typeof ceremonySchema>): Promise<User> {
  const c = takeChallenge(input.cid, 'login')
  const row = await repos(db).passkeys.byId(input.credential.id)
  if (!row) throw new HttpError(404, 'unknown_passkey', 'This passkey does not belong to an account here')
  const rp = relyingParty()
  let v
  try {
    v = await verifyAuthenticationResponse({
      response: input.credential as unknown as AuthenticationResponseJSON,
      expectedChallenge: c.challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      requireUserVerification: false,
      credential: { id: row.id, publicKey: Buffer.from(row.publicKey, 'base64url'), counter: row.counter, transports: row.transports as AuthenticatorTransportFuture[] },
    })
  } catch {
    // the library's message can echo fields from the request: keep it out of the answer
    throw new HttpError(400, 'passkey_failed', 'The passkey could not be checked, please try again')
  }
  if (!v.verified) throw new HttpError(400, 'passkey_failed', 'The passkey could not be checked, please try again')
  await repos(db).passkeys.used(row.id, v.authenticationInfo.newCounter)
  const u = await repos(db).account.byId(row.userId)
  if (!u) throw new HttpError(404, 'unknown_passkey', 'This passkey does not belong to an account here')
  return u
}

// ------------------------------------------------------- signed-in owners --

export async function listPasskeys(db: Db, user: User) {
  const rows = await repos(db).passkeys.ofUser(user.id)
  return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt }))
}

export async function addOptions(db: Db, user: User) {
  const mine = await repos(db).passkeys.ofUser(user.id)
  if (mine.length >= MAX_PASSKEYS) throw new HttpError(409, 'passkey_limit', `An account can have at most ${MAX_PASSKEYS} passkeys`)
  const rp = relyingParty()
  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userID: new TextEncoder().encode(user.id),
    userName: user.email,
    userDisplayName: user.displayName,
    attestationType: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
    // the same device twice would only be a duplicate row
    excludeCredentials: mine.map((m) => ({ id: m.id, transports: m.transports as AuthenticatorTransportFuture[] })),
  })
  return { cid: putChallenge({ kind: 'add', challenge: options.challenge, userId: user.id }), options }
}

export async function addPasskey(db: Db, user: User, input: z.infer<typeof addPasskeySchema>) {
  const c = takeChallenge(input.cid, 'add')
  if (c.userId !== user.id) throw new HttpError(400, 'challenge_expired', 'That took too long, please try again')
  const cred = await verifyNew(input.credential as unknown as RegistrationResponseJSON, c.challenge)
  return storePasskey(db, user.id, cred, input.name)
}

export async function storePasskey(db: Db, userId: string, cred: NewCredential, name?: string) {
  const pk = repos(db).passkeys
  if ((await pk.countOf(userId)) >= MAX_PASSKEYS) throw new HttpError(409, 'passkey_limit', `An account can have at most ${MAX_PASSKEYS} passkeys`)
  if (await pk.byId(cred.id)) throw new HttpError(409, 'passkey_exists', 'This passkey is already registered')
  const row = await pk.add({ id: cred.id, userId, publicKey: cred.publicKey, counter: cred.counter, transports: cred.transports, name: passkeyName(name), lastUsedAt: new Date() })
  return { id: row.id, name: row.name, createdAt: row.createdAt, lastUsedAt: row.lastUsedAt }
}

export async function renamePasskey(db: Db, user: User, id: string, name: string) {
  if (!(await repos(db).passkeys.rename(user.id, id, passkeyName(name)))) throw new HttpError(404, 'not_found', 'Passkey not found')
}

/** Never the last way in: the last passkey goes only while a password can still sign in. */
export async function removePasskey(db: Db, user: User, id: string) {
  const mine = await repos(db).passkeys.ofUser(user.id)
  if (!mine.some((m) => m.id === id)) throw new HttpError(404, 'not_found', 'Passkey not found')
  if (mine.length === 1 && !user.passwordHash) throw new HttpError(409, 'last_way_in', 'This is your only way to sign in. Set a password or add another passkey first.')
  await repos(db).passkeys.remove(user.id, id)
}

// ------------------------------------------------------------------- shared --

interface NewCredential {
  id: string
  publicKey: string
  counter: number
  transports: string[]
}

async function verifyNew(response: RegistrationResponseJSON, challenge: string): Promise<NewCredential> {
  const rp = relyingParty()
  let v
  try {
    v = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: rp.origin, expectedRPID: rp.rpID, requireUserVerification: false })
  } catch {
    throw new HttpError(400, 'passkey_failed', 'The passkey could not be checked, please try again')
  }
  if (!v.verified || !v.registrationInfo) throw new HttpError(400, 'passkey_failed', 'The passkey could not be checked, please try again')
  const c = v.registrationInfo.credential
  return { id: c.id, publicKey: Buffer.from(c.publicKey).toString('base64url'), counter: c.counter ?? 0, transports: transportsOf(response.response?.transports) }
}
