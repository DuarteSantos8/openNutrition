// Meal-photo analysis workflow:
//   photo -> provider -> strict schema -> catalogue matches -> editable confirmation -> diary.
// Nothing reaches the diary without the user confirming. Quantities are estimates and every
// entry created from a photo is flagged as estimated. Nutrients come from the catalogue.

import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { and, eq, isNotNull, lt } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { aiAnalyses } from '@/db/schema'
import { config } from '@/server/config'
import { HttpError, notFound } from '@/server/http'
import type { User } from '@/server/session'
import { localName } from '@/i18n/locales'
import { addEntry, deleteEntry, entryDto } from '../diary/service'
import { foodDto, getFood, searchFoods, type Food } from '../foods/service'
import { estimateFoods, type FoodEstimate } from './describe'
import { processMealPhoto } from './image'
import { cookedWords, foodWords, labelScore, notEnglish, sameFood, sameInGerman } from './labelMatch'
import { GOOD_MATCH, matchScore, NO_MATCH, queriesFor } from './rank'
import { scaleGrams } from './scale'
import { AI_ERROR_STATUS, AiProviderError, providerFor } from './providers'
import { loadAiConfig } from './settings'
import { analysisJsonSchema, parseAnalysis, photoPrompt, type AiCandidate } from './schema'

export type Analysis = typeof aiAnalyses.$inferSelect

export interface CandidateWithMatches extends AiCandidate {
  matches: ReturnType<typeof matchDto>[]
  /** the model's own numbers, for a food without a match (only my own foods) */
  estimate?: FoodEstimate | null
}

const keptSchema = z.object({
  name: z.string().trim().min(1).max(300),
  label: z.string().trim().min(1).max(300),
  foodId: z.uuid().nullable(),
  amount: z.number().min(0).max(10000).nullable(),
  /** what that amount weighs, when it is a weight: the scale's total minus this is left for the rest */
  grams: z.number().min(0).max(10000).nullable(),
  estimate: z.object({ grams: z.number().positive().max(10000).nullable(), nutrients: z.record(z.string().max(40), z.number().min(0).max(100000)) }).nullable(),
})

/** What can come along with a photo. All of it is optional. */
export const analyzeOptionsSchema = z.object({
  /** what the camera cannot see, in the person's words */
  note: z.string().trim().max(500).optional(),
  /** the whole meal on the scale, in grams */
  weight: z.number().min(1).max(10000).optional(),
  /** look again: the analysis this one corrects. It stays as it is; the page replaces it when this one is good. */
  previous: z.uuid().optional(),
  /** foods the person changed or added by hand: they stay, and are not looked for again */
  kept: z.array(keptSchema).max(40).default([]),
  /** only the person's own foods; left out, the setting decides */
  ownOnly: z.boolean().optional(),
  /** names of foods the person took out */
  removed: z.array(z.string().trim().min(1).max(300)).max(40).default([]),
})
export type AnalyzeOptions = z.input<typeof analyzeOptionsSchema>

/** What `ai_analyses.result` holds. While pending or failed only the first part is there. */
export interface StoredResult {
  note?: string | null
  weight?: number | null
  /** the analysis this one corrects */
  refines?: string | null
  kept?: (z.infer<typeof keptSchema> & { match: ReturnType<typeof matchDto> | null })[]
  removed?: string[]
  ownOnly?: boolean
  /** the amounts were scaled to `weight` */
  scaled?: boolean
  isFood?: boolean
  uncertainties?: string[]
  candidates?: CandidateWithMatches[]
}

function matchDto(f: ReturnType<typeof foodDto>) {
  return {
    id: f.id,
    name: f.name,
    names: f.names,
    brand: f.brand,
    source: f.source,
    basisUnit: f.basisUnit,
    nutrients: f.nutrients,
    servings: f.servings,
    defaultServingId: f.defaultServingId,
    completeness: f.completeness,
  }
}

function photoDir(userId: string) {
  return path.join(config().UPLOAD_DIR, 'meal-photos', userId)
}

let pingCache: { at: number; ok: boolean; key: string } | null = null

export async function aiStatus(db: Db, user: User) {
  const p = providerFor((await loadAiConfig(db)).cfg, user.id)
  if (!p) return { enabled: false, available: false, provider: 'none', model: null, thirdParty: false, consentRequired: false, canConfigure: user.role === 'admin' }
  const key = p.id + p.model
  if (!pingCache || pingCache.key !== key || Date.now() - pingCache.at > 30_000) pingCache = { at: Date.now(), ok: await p.ping(AbortSignal.timeout(2500)), key }
  return {
    enabled: true,
    available: pingCache.ok,
    provider: p.id,
    model: p.model,
    thirdParty: p.thirdParty,
    consentRequired: p.thirdParty && !user.settings.aiPhotoConsent,
    canConfigure: user.role === 'admin',
    photoRetentionDays: user.settings.photoRetentionDays,
  }
}

const FILLER = new Set(['and', 'with', 'the', 'raw', 'fresh', 'cooked', 'food', 'dish', 'small', 'large', 'piece', 'slice', 'plain', 'mixed'])
/** Word stems of a food name, so "carrots" still finds "Carrots, raw" and "Karotten" stays apart. */
function stems(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z]+/)
    .filter((w) => w.length >= 3 && !FILLER.has(w))
    .map((w) => w.slice(0, Math.max(4, w.length - 2)))
}

/** Words that describe a food but never name one: sharing only these ("white") is no match. */
const MODIFIERS = new Set(
  'white brown black green yellow golden dark light whole grain long short cooked boiled steamed fried stir grilled roasted baked braised stewed poached sauteed sliced chopped diced ground dried dry uncooked frozen canned sweet unsweetened lean boneless skinless organic'
    .split(' ')
    .flatMap(stems),
)
const COOKED = /\b(cooked|boiled|steamed|fried|stir|grilled|roasted|baked|braised|stewed|poached|sauteed|prepared)\b/
const DRY = /\b(raw|dry|dried|uncooked)\b/
/** Ready to eat without cooking: a canned staple is soaked, not dry. */
const READY = /\b(canned|drained|jarred)\b/
/** Foods eaten cooked whose dry form weighs about a third as much: dry rice for cooked rice triples the calories. */
const STAPLES = new Set(['rice', 'pasta', 'spaghetti', 'macaroni', 'noodle', 'noodles', 'quinoa', 'couscous', 'bulgur', 'barley', 'millet', 'lentil', 'lentils', 'chickpea', 'chickpeas', 'oatmeal', 'porridge'])

const plainWords = (s: string) =>
  s
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z]+/)
    .filter(Boolean)

/**
 * Find catalogue candidates for one AI guess: the name first, then its search terms. A result
 * must share a real word with what the model saw; the fuzzy search alone would otherwise offer
 * tomato purée for "pizza" when the catalogue has no pizza. A colour or a cooking word is not
 * enough ("white" would offer white grapefruit juice for white rice). A staple on a plate is
 * cooked, so its dry entry and its flour are left out unless the model says it is dry. The rest
 * is ranked by `matchScore`: plain, generic entries before mixed dishes and branded products.
 *
 * In another language than English the catalogue is also searched with `label`, and such a hit is
 * judged by the label's own words (`labelScore`): a French table has no English names (#155).
 * `ownOnly` leaves the catalogue out: a food of your own that really is this food, or nothing.
 */
export async function matchCandidate(db: Db, userId: string, c: Pick<AiCandidate, 'name' | 'searchTerms'> & { label?: string | null }, opts: { locale?: string; ownOnly?: boolean } = {}): Promise<Food[]> {
  const guess = [c.name, ...c.searchTerms]
  const all = [...new Set(guess.flatMap(stems))]
  const heads = all.filter((st) => !MODIFIERS.has(st))
  const want = heads.length ? heads : all
  // the name decides the state and the staple: search terms are other names, and "raw white rice"
  // or "oatmeal" among them must not make cooked rice dry or rolled oats porridge
  const named = plainWords(c.name)
  const saysDry = DRY.test(named.join(' '))
  const staple = !saysDry && named.some((w) => STAPLES.has(w))
  const related = (f: Food) => {
    // any of its names: the Swiss table's main name is German, its English one stands beside it
    const names = [f.name, f.brand ?? '', ...Object.values(f.names ?? {})].join(' ')
    const words = plainWords(names)
    if (!want.some((st) => words.some((w) => w.startsWith(st)))) return false
    // a staple needs a cooked or canned entry: "white rice, long grain, unenriched" is dry without saying so
    return !staple || f.source === 'user' || COOKED.test(words.join(' ')) || READY.test(words.join(' ')) || cookedWords(names)
  }
  const label = c.label?.trim()
  const foreign = label && opts.locale !== 'en' && label.toLowerCase() !== c.name.toLowerCase() ? label : null
  /** how well a food fits the everyday name, by its names in that language; null when it is another food */
  const labels = foreign ? sameInGerman(foreign, opts.locale) : []
  const byLabel = (f: Food): number | null => {
    if (!foreign) return null
    const local = opts.locale ? localName(f.names, opts.locale) : undefined
    // an English record's main name says nothing here: a "raisin" is a grape in French
    const names = [local, f.language === 'en' && f.source !== 'user' ? undefined : f.name].filter((n): n is string => !!n)
    // what someone saved is what they eat: "Omas Linsensuppe" need not say that it is cooked
    const scores = names.filter((n) => !staple || f.source === 'user' || cookedWords(n) || COOKED.test(plainWords(n).join(' '))).flatMap((n) => labels.map((l) => labelScore(l, n, opts.locale)))
    const found = scores.filter((s) => s !== null)
    return found.length ? Math.max(...found) : null
  }
  // your own foods first (#69): the 2% tvorog you saved beats a catalogue entry with a similar
  // name. They are often named in your own language, so the everyday name (label) is searched too.
  // One that only shares a word is another food (#182): a tuna salad is not your pomegranate salad.
  // It stays on offer, after what the catalogue has.
  const everyday = label ? (opts.locale === 'en' ? [label] : sameInGerman(label, opts.locale)) : []
  // "salad" next to "coleslaw" is only the wider word: one word alone has to be the whole name
  const terms = c.searchTerms.filter((x) => plainWords(x).length > 1)
  const single = new Set(c.searchTerms.filter((x) => plainWords(x).length === 1).map((x) => x.trim().toLowerCase()))
  const sure = (f: Food) => {
    const all = [f.name, ...Object.values(f.names ?? {})].filter((n): n is string => !!n)
    return all.some((n) => everyday.some((l) => sameFood(l, n, opts.locale ?? 'en', c.name)) || single.has(n.trim().toLowerCase()) || (!notEnglish(n, opts.locale) && [c.name, ...terms].some((x) => sameFood(x, n, 'en'))))
  }
  const own = new Map<string, Food>()
  const alike = new Map<string, Food>()
  let first: Food | undefined
  for (const q of [...new Set([...everyday, label ? foodWords(label) : null, ...guess].filter((x): x is string => !!x))].slice(0, 9)) {
    const r = await searchFoods(db, userId, { q, page: 1, pageSize: 6, sort: 'relevance', complete: false, mine: true, source: undefined, hasBarcode: undefined })
    if (q === label) first = r.items[0]
    for (const f of r.items) {
      if (sure(f)) own.set(f.id, f)
      else if ((byLabel(f) ?? 0) > 1 || related(f)) alike.set(f.id, f)
    }
    if (own.size) break
  }
  // only your own foods: one that is something else would hide the estimate that is promised instead
  if (opts.ownOnly) return [...own.values()].slice(0, 5)
  // catalogue entries, best first; the whole catalogue only when the generic tables have no good match
  const seen = new Map<string, { food: Food; score: number }>()
  const add = (items: Food[]) => {
    for (const [i, food] of items.entries()) {
      if (own.has(food.id) || alike.has(food.id) || !related(food)) continue
      // scored on the English name; search order breaks ties
      const tieBreak = i * 0.01
      const score = matchScore(c, { name: food.names?.en ?? food.name, source: food.source, kcal: food.nutrients.energy ?? null }) - tieBreak
      const old = seen.get(food.id)
      if (score > NO_MATCH && (!old || old.score < score)) seen.set(food.id, { food, score })
    }
  }
  // hits on the everyday name; the same food in the person's own language goes first
  const local = new Set<string>()
  const addLocal = (items: Food[]) => {
    for (const [i, food] of items.entries()) {
      const fits = own.has(food.id) || alike.has(food.id) || food.nutrients.energy == null ? null : byLabel(food)
      if (fits === null || fits < 1) continue
      const score = fits + (food.source === 'off' ? -1.5 : 1) - i * 0.01
      local.add(food.id)
      const old = seen.get(food.id)
      if (!old || old.score < score) seen.set(food.id, { food, score })
    }
  }
  const search = async (q: string, source?: string[], locale?: string) => {
    const r = await searchFoods(db, userId, { q, page: 1, pageSize: 15, sort: 'relevance', complete: false, mine: false, source, hasBarcode: undefined }, locale)
    return r.items
  }
  const GENERIC = ['usda', 'swiss', 'tfda', 'csv', 'user']
  for (const q of queriesFor(c)) add(await search(q, GENERIC))
  if (foreign) addLocal(await search(foreign, GENERIC, opts.locale))
  const best = Math.max(NO_MATCH, ...[...seen.values()].map((x) => x.score))
  if (best < GOOD_MATCH) {
    for (const q of guess.slice(0, 4)) add(await search(q))
    if (foreign) addLocal(await search(foreign, undefined, opts.locale))
  }
  const ranked = [...seen.values()].sort((a, b) => b.score - a.score).map((x) => x.food)
  // the best hit of the search may be the food under a name nobody could match, so it can be picked, but is no guess
  const also = ranked.length ? ([...alike.values()][0] ?? (first && !own.has(first.id) ? first : undefined)) : undefined
  const out = [...own.values(), ...ranked].slice(0, also ? 4 : 5)
  // five English entries must not push out the only one in the person's language
  const mine = ranked.find((f) => local.has(f.id))
  if (mine && !out.includes(mine)) out[out.length - 1] = mine
  if (also) out.push(also)
  return out
}

export async function purgeExpiredPhotos(db: Db) {
  const expired = await db
    .select({ id: aiAnalyses.id, imagePath: aiAnalyses.imagePath })
    .from(aiAnalyses)
    .where(and(isNotNull(aiAnalyses.imagePath), lt(aiAnalyses.imageExpiresAt, new Date())))
  for (const e of expired) {
    if (e.imagePath) await rm(e.imagePath, { force: true })
    await db.update(aiAnalyses).set({ imagePath: null, imageExpiresAt: null }).where(eq(aiAnalyses.id, e.id))
  }
  return expired.length
}

/** Local models on a small CPU are slow; give them at least this long. */
const LOCAL_MIN_TIMEOUT_MS = 600_000

/** Analyses still waiting for the provider, so discarding one also stops the model. */
const running = new Map<string, AbortController>()

/** On top of that, for the estimate of foods without a match: words only, so quick. */
const ESTIMATE_TIMEOUT_MS = 180_000

/** "Look again" that is still being answered: a second tap gets the same analysis, not another one. */
const looking = new Map<string, ReturnType<typeof startAnalysis>>()

export function timeoutFor(providerId: string) {
  return providerId === 'ollama' ? Math.max(config().AI_TIMEOUT_MS, LOCAL_MIN_TIMEOUT_MS) : config().AI_TIMEOUT_MS
}

/** Models (small local ones especially) sometimes repeat an item; keep the first of each. */
function dedupe(foods: AiCandidate[]): AiCandidate[] {
  const seen = new Set<string>()
  return foods.filter((f) => {
    const k = f.name.toLowerCase().replace(/\s+/g, ' ').trim()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/**
 * Start an analysis. It runs as a job: when the provider answers within a few seconds the
 * finished analysis comes back directly; a slow (local) model answers later and the client
 * polls `GET /api/v1/ai/analyses/{id}`, which shows status "pending" until then.
 *
 * With `previous` it looks at the same photo again, with the person's correction and the earlier
 * answer. That is a new analysis: the earlier one is untouched, so a failure costs nothing.
 */
export async function analyzeMealPhoto(db: Db, user: User, file: Buffer, opts: { wait?: number; onLate?: (a: Analysis) => void; input?: AnalyzeOptions } = {}) {
  const input = analyzeOptionsSchema.parse(opts.input ?? {})
  if (!input.previous) return startAnalysis(db, user, file, input, opts)
  const key = JSON.stringify([user.id, input])
  const running = looking.get(key)
  if (running) return running
  const p = startAnalysis(db, user, file, input, { ...opts, onEnd: () => looking.delete(key) })
  looking.set(key, p)
  p.catch(() => looking.delete(key))
  return p
}

const sameName = (a: string, b: string) => a.toLowerCase().replace(/\s+/g, ' ').trim() === b.toLowerCase().replace(/\s+/g, ' ').trim()

async function startAnalysis(db: Db, user: User, file: Buffer, input: z.infer<typeof analyzeOptionsSchema>, opts: { wait?: number; onLate?: (a: Analysis) => void; onEnd?: () => void }) {
  const provider = providerFor((await loadAiConfig(db)).cfg, user.id)
  if (!provider) throw new HttpError(503, 'ai_disabled', 'Photo analysis is not set up on this server. Add the foods manually.')
  if (provider.thirdParty && !user.settings.aiPhotoConsent)
    throw new HttpError(412, 'consent_required', 'This server sends photos to an external AI provider. Confirm in Settings before using photo analysis.')
  await purgeExpiredPhotos(db).catch(() => {})
  const before = input.previous ? await getAnalysis(db, user.id, input.previous) : null
  if (before && before.status !== 'done') throw new HttpError(409, 'not_refinable', 'This analysis can no longer be corrected')
  const earlier = before?.result as StoredResult | undefined
  // every correction so far counts, the newest last; a long history drops its oldest part
  const note = [earlier?.note, input.note].filter(Boolean).join('\n').slice(-1500) || null
  const ownOnly = input.ownOnly ?? !!user.settings.aiOwnFoodsOnly
  const fixed = [...input.kept.map((k) => k.name), ...input.removed]
  const isFixed = (c: { name: string }) => fixed.some((s) => sameName(s, c.name))
  // kept with the analysis, so a page opened later (a slow model) can put the whole list together
  const kept = await Promise.all(input.kept.map(async (k) => ({ ...k, match: k.foodId ? await getFood(db, user.id, k.foodId).then((f) => matchDto(foodDto(f)), () => null) : null })))
  const asked: StoredResult = { note, weight: input.weight ?? null, refines: input.previous ?? null, kept, removed: input.removed, ownOnly }
  const prompt = photoPrompt(user.locale, { note, settled: fixed, previous: earlier?.candidates?.filter((c) => !isFixed(c)) })

  const jpeg = await processMealPhoto(file, config().MAX_UPLOAD_MB * 1048576)
  const id = crypto.randomUUID()
  const cancel = new AbortController()
  const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(timeoutFor(provider.id))])
  const retention = user.settings.photoRetentionDays
  let imagePath: string | null = null
  if (retention > 0) {
    await mkdir(photoDir(user.id), { recursive: true })
    imagePath = path.join(photoDir(user.id), `${id}.jpg`)
    await writeFile(imagePath, jpeg, { mode: 0o600 })
  }
  const [pending] = await db
    .insert(aiAnalyses)
    .values({ id, userId: user.id, provider: provider.id, model: provider.model, status: 'pending', result: asked, imagePath, imageExpiresAt: imagePath ? new Date(Date.now() + retention * 86_400_000) : null })
    .returning()

  running.set(id, cancel)
  const job = (async () => {
    let parsed
    try {
      parsed = parseAnalysis(await provider.analyze(jpeg.toString('base64'), signal, user.locale, { kind: 'photo', prompt, schema: analysisJsonSchema }))
    } catch (e) {
      const message = e instanceof AiProviderError ? e.message : (e as Error).message
      const code = e instanceof AiProviderError ? `ai_${e.kind}` : 'ai_bad_response'
      // the code goes in front of the stored text, so a later poll can still say what happened
      const [row] = await db.update(aiAnalyses).set({ status: 'failed', error: `[${code}] ${message}`.slice(0, 500) }).where(and(eq(aiAnalyses.id, id), eq(aiAnalyses.status, 'pending'))).returning()
      const status = e instanceof AiProviderError ? AI_ERROR_STATUS[e.kind] : 502
      return { row, error: new HttpError(status, code, message + '. You can still add the foods manually.', { analysisId: id }) }
    }
    const candidates: CandidateWithMatches[] = []
    try {
      const found = dedupe(parsed.foods).filter((c) => !isFixed(c))
      if (input.weight) {
        // foods the person already weighed or corrected keep their amount: the rest shares what is left
        const left = input.weight - input.kept.reduce((a, k) => a + (k.grams ?? 0), 0)
        const grams = scaleGrams(found.map((c) => c.estimatedGrams), left)
        if (grams) {
          found.forEach((c, i) => (c.estimatedGrams = grams[i]))
          asked.scaled = true
        }
      }
      for (const c of found) candidates.push({ ...c, matches: (await matchCandidate(db, user.id, c, { locale: user.locale, ownOnly })).map((f) => matchDto(foodDto(f))) })
      const missing = candidates.filter((c) => !c.matches.length)
      if (ownOnly && missing.length) {
        // without an answer the food stays without a match, and the page offers to ask again
        const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(Math.min(timeoutFor(provider.id), ESTIMATE_TIMEOUT_MS))])
        const estimates = await estimateFoods(provider, user.locale, missing.map((c) => ({ name: c.name, grams: c.estimatedGrams })), signal).catch(() => [])
        missing.forEach((c, i) => (c.estimate = estimates[i] ?? null))
      }
    } catch (e) {
      // the catalogue failed us, not the model: still a finished, failed analysis, not a stuck one
      const [row] = await db.update(aiAnalyses).set({ status: 'failed', error: 'Could not look up the foods' }).where(and(eq(aiAnalyses.id, id), eq(aiAnalyses.status, 'pending'))).returning()
      console.error('photo matching:', (e as Error).message)
      return { row, error: new HttpError(500, 'internal', 'Something went wrong', { analysisId: id }) }
    }
    const result: StoredResult = { ...asked, isFood: parsed.isFood, uncertainties: parsed.uncertainties, candidates }
    // a user who discarded it while it was running keeps it discarded
    const [row] = await db.update(aiAnalyses).set({ status: 'done', result }).where(and(eq(aiAnalyses.id, id), eq(aiAnalyses.status, 'pending'))).returning()
    return { row: row ?? pending, error: null }
  })().finally(() => {
    running.delete(id)
    opts.onEnd?.()
  })

  let timer: ReturnType<typeof setTimeout> | undefined
  const settled = await Promise.race([job, new Promise<null>((r) => (timer = setTimeout(() => r(null), opts.wait ?? config().AI_INLINE_WAIT_MS)))])
  clearTimeout(timer)
  if (!settled) {
    // no "done" or "failed" push for an analysis the user cancelled
    job.then((j) => j.row && !cancel.signal.aborted && opts.onLate?.(j.row)).catch(() => {})
    return { analysis: analysisDto(pending), done: false }
  }
  if (settled.error) throw settled.error
  return { analysis: analysisDto(settled.row), done: true }
}

export function analysisDto(a: Analysis) {
  const { userId: _u, imagePath, error, ...rest } = a
  // a failed analysis stores "[ai_auth] text": the code for the app's own words, the text for logs
  const m = /^\[(ai_[a-z_]+)\] (.*)$/s.exec(error ?? '')
  return { ...rest, error: m ? m[2] : error, errorCode: m ? m[1] : null, hasPhoto: !!imagePath }
}

export async function getAnalysis(db: Db, userId: string, id: string): Promise<Analysis> {
  if (!z.uuid().safeParse(id).success) throw notFound('analysis')
  const [a] = await db.select().from(aiAnalyses).where(and(eq(aiAnalyses.id, id), eq(aiAnalyses.userId, userId))).limit(1)
  if (!a) throw notFound('analysis')
  if (a.status === 'pending' && Date.now() - a.createdAt.getTime() > timeoutFor(a.provider) + ESTIMATE_TIMEOUT_MS + 60_000) {
    const [row] = await db.update(aiAnalyses).set({ status: 'failed', error: 'The analysis was interrupted. Try the photo again.' }).where(and(eq(aiAnalyses.id, a.id), eq(aiAnalyses.status, 'pending'))).returning()
    return row ?? (await db.select().from(aiAnalyses).where(eq(aiAnalyses.id, a.id)))[0]
  }
  return a
}

export const confirmSchema = z.object({
  date: z.iso.date(),
  mealSlot: z.string().min(1).max(32),
  items: z
    .array(
      z.union([
        z.object({ foodId: z.uuid(), amount: z.number().positive().max(10000), unit: z.string().min(1).max(40) }),
        // a food the catalogue does not have: the user types the nutrients
        z.object({ custom: z.object({ name: z.string().trim().min(1).max(200), nutrients: z.record(z.string(), z.number().min(0).max(100000)) }) }),
      ]),
    )
    .min(1)
    // the model may name 20 foods, and the person adds what it missed
    .max(40),
})

/** The user-reviewed result becomes diary entries, flagged as estimated. */
export async function confirmAnalysis(db: Db, user: User, id: string, input: z.infer<typeof confirmSchema>) {
  const a = await getAnalysis(db, user.id, id)
  if (a.status !== 'done') throw new HttpError(409, 'not_confirmable', a.status === 'confirmed' ? 'This analysis was already saved' : 'This analysis cannot be saved')
  // taken before anything is written, so a double tap cannot log the meal twice
  const [taken] = await db.update(aiAnalyses).set({ status: 'confirmed', confirmedAt: new Date() }).where(and(eq(aiAnalyses.id, a.id), eq(aiAnalyses.status, 'done'))).returning({ id: aiAnalyses.id })
  if (!taken) throw new HttpError(409, 'not_confirmable', 'This analysis was already saved')
  const entries: ReturnType<typeof entryDto>[] = []
  try {
    for (const item of input.items) {
      const e =
        'foodId' in item
          ? await addEntry(db, user, { date: input.date, mealSlot: input.mealSlot, foodId: item.foodId, amount: item.amount, unit: item.unit, sourceKind: 'ai_photo', estimated: true, aiAnalysisId: a.id })
          : await addEntry(db, user, { date: input.date, mealSlot: input.mealSlot, custom: item.custom, amount: 1, unit: 'serving', sourceKind: 'ai_photo', estimated: true, aiAnalysisId: a.id })
      entries.push(entryDto(e))
    }
  } catch (e) {
    // one food could not be saved: none of the meal stays, so saving again does not double the rest
    for (const x of entries) await deleteEntry(db, user.id, x.id)
    await db.update(aiAnalyses).set({ status: 'done', confirmedAt: null }).where(eq(aiAnalyses.id, a.id))
    throw e
  }
  return entries
}

export async function discardAnalysis(db: Db, userId: string, id: string) {
  const a = await getAnalysis(db, userId, id)
  running.get(a.id)?.abort()
  if (a.imagePath) await rm(a.imagePath, { force: true })
  await db.update(aiAnalyses).set({ status: a.status === 'confirmed' ? 'confirmed' : 'discarded', imagePath: null, imageExpiresAt: null }).where(eq(aiAnalyses.id, a.id))
}
