// Supplements: the catalogue with its ingredients, a person's stack and their intakes.
import { and, asc, desc, eq, gte, inArray, isNull, lte, notInArray, or, sql, type SQL } from 'drizzle-orm'
import { wordSimilarity } from '@/db/dialect/trigram'
import type { RepoCtx } from '.'
import { escapeLike } from './foods-search'

type Tables = typeof import('@/db/schema')
type Supplement = Tables['supplements']['$inferSelect']
type NewSupplement = Tables['supplements']['$inferInsert']
type NewIngredient = Tables['supplementIngredients']['$inferInsert']
type NewStackItem = Tables['userSupplements']['$inferInsert']
type NewIntake = Tables['supplementIntakes']['$inferInsert']

const FUZZY_MIN = 0.45

export function supplementsRepo({ db, dialect, t }: RepoCtx) {
  const s = t.supplements
  const si = t.supplementIngredients
  const us = t.userSupplements
  const it = t.supplementIntakes
  /** Catalogue products and this person's own. */
  const visibleTo = (userId: string): SQL => or(isNull(s.ownerId), eq(s.ownerId, userId))!
  return {
    // --------------------------------------------------------------- catalogue --
    /** Upsert by (source, source_id) and replace the ingredient rows; the product's id. */
    async upsert(v: NewSupplement, ingredients: Omit<NewIngredient, 'supplementId' | 'position'>[]): Promise<string> {
      const [row] = await dialect.upsertReturning(db, s, v, { target: [s.source, s.sourceId], set: v })
      await db.delete(si).where(eq(si.supplementId, row.id))
      if (ingredients.length) await db.insert(si).values(ingredients.map((i, position) => ({ ...i, supplementId: row.id, position })))
      return row.id
    },
    async visible(userId: string, id: string): Promise<Supplement | null> {
      const [r] = await db.select().from(s).where(and(eq(s.id, id), visibleTo(userId))).limit(1)
      return r ?? null
    },
    async byBarcode(userId: string, keys: string[]): Promise<Supplement | null> {
      const [r] = await db.select().from(s).where(and(inArray(s.barcode, keys), visibleTo(userId))).limit(1)
      return r ?? null
    },
    ingredientsOf: (id: string) => db.select().from(si).where(eq(si.supplementId, id)).orderBy(asc(si.position)),
    ingredientsOfMany: (ids: string[]) => (ids.length ? db.select().from(si).where(inArray(si.supplementId, ids)) : Promise.resolve([])),
    async removeOwn(userId: string, id: string) {
      await db.delete(s).where(and(eq(s.id, id), eq(s.ownerId, userId)))
    },

    /** `key` is searchKey() of the query ('' lists the newest). */
    async search(userId: string, key: string, category: string | undefined, page: number, pageSize: number): Promise<Supplement[]> {
      const where: SQL[] = [visibleTo(userId)]
      if (category) where.push(eq(s.category, category as Supplement['category']))
      const like = sql`${s.searchText} like ${'%' + escapeLike(key) + '%'}`
      const fuzzy = key ? dialect.wordSimilarity(key, s.searchText) : null
      if (key) where.push(fuzzy ? sql`(${like} or ${fuzzy} >= ${FUZZY_MIN})` : like)
      const rows = await db
        .select()
        .from(s)
        .where(and(...where))
        .orderBy(fuzzy ? sql`${fuzzy} desc` : key ? sql`char_length(${s.searchText}) asc` : desc(s.updatedAt), asc(s.name))
        .limit(pageSize + 1)
        .offset((page - 1) * pageSize)
      if (!key || fuzzy || rows.length > pageSize || key.length < 4) return rows
      // no trigrams in SQL: the last page is topped up with names a misspelling is close to
      const grams = [...new Set(Array.from({ length: key.length - 2 }, (_, i) => key.slice(i, i + 3)).filter((g) => !g.includes(' ')))].slice(0, 6)
      if (!grams.length) return rows
      const base = where.slice(0, -1)
      const have = rows.map((r) => r.id)
      const candidates = await db
        .select()
        .from(s)
        .where(and(...base, or(...grams.map((g) => sql`${s.searchText} like ${'%' + escapeLike(g) + '%'}`)), ...(have.length ? [notInArray(s.id, have)] : [])))
        .limit(2000)
      const extra = candidates
        .map((c) => ({ c, w: wordSimilarity(key, c.searchText) }))
        .filter((x) => x.w >= FUZZY_MIN)
        .sort((a, b) => b.w - a.w)
        .map((x) => x.c)
      return [...rows, ...extra].slice(0, pageSize)
    },

    // ------------------------------------------------------------------- stack --
    async putStackItem(v: NewStackItem) {
      const [r] = await dialect.upsertReturning(db, us, v, { target: [us.userId, us.supplementId], set: v })
      return r
    },
    async stackItem(userId: string, id: string) {
      const [r] = await db.select().from(us).where(and(eq(us.id, id), eq(us.userId, userId))).limit(1)
      return r ?? null
    },
    async stackItemFor(userId: string, supplementId: string) {
      const [r] = await db.select().from(us).where(and(eq(us.userId, userId), eq(us.supplementId, supplementId))).limit(1)
      return r ?? null
    },
    async updateStackItem(id: string, set: Partial<NewStackItem>) {
      const [r] = await dialect.updateReturning(db, us, set, eq(us.id, id))
      return r
    },
    async removeStackItem(userId: string, id: string) {
      await db.delete(us).where(and(eq(us.id, id), eq(us.userId, userId)))
    },
    stack: (userId: string) =>
      db
        .select({ item: us, supplement: s })
        .from(us)
        .innerJoin(s, eq(s.id, us.supplementId))
        .where(eq(us.userId, userId))
        .orderBy(desc(us.favourite), asc(s.name)),

    // ----------------------------------------------------------------- intakes --
    dayIntakes: (userId: string, date: string) => db.select().from(it).where(and(eq(it.userId, userId), eq(it.date, date))),
    async doseTaken(userId: string, supplementId: string, date: string, time: string): Promise<boolean> {
      const r = await db
        .select({ id: it.id })
        .from(it)
        .where(and(eq(it.userId, userId), eq(it.supplementId, supplementId), eq(it.date, date), eq(it.scheduledTime, time)))
        .limit(1)
      return r.length > 0
    },
    async addIntake(v: NewIntake) {
      const [r] = await dialect.insertReturning(db, it, v)
      return r
    },
    /** false when there was none */
    async removeIntake(userId: string, id: string): Promise<boolean> {
      return (await dialect.deleteReturning(db, it, and(eq(it.id, id), eq(it.userId, userId)))).length > 0
    },
    intakesBetween: (userId: string, from: string, to: string) =>
      db.select().from(it).where(and(eq(it.userId, userId), gte(it.date, from), lte(it.date, to))).orderBy(desc(it.takenAt)),
  }
}
