import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { supplementIngredients, supplements } from '@/db/schema'
import { isLocale } from '@/i18n/locales'
import { mergeNames, supplementSearchText, type NameMap } from '@/lib/supplements/translation'
import { lockTranslationWrites } from '@/lib/supplements/translation-lock'

export interface NameFile {
  supplements?: Record<string, NameMap>
  ingredients?: Record<string, NameMap>
}

export interface NameFileStats {
  products: number
  ingredients: number
  unmatchedProducts: string[]
  unmatchedIngredients: string[]
}

const NameMapSchema = z.record(z.string(), z.string().trim().min(1)).superRefine((map, ctx) => {
  for (const locale of Object.keys(map)) {
    if (!isLocale(locale)) ctx.addIssue({ code: 'custom', message: `unknown locale: ${locale}` })
  }
})

const NameFileSchema = z.strictObject({
  supplements: z.record(z.string(), NameMapSchema).optional(),
  ingredients: z.record(z.string(), NameMapSchema).optional(),
})

export function parseNameFile(raw: unknown): NameFile {
  return NameFileSchema.parse(raw)
}

/** Order-independent equality for name maps, so an unchanged row is not rewritten. */
function sameNames(a: NameMap | null | undefined, b: NameMap): boolean {
  const left = a ?? {}
  const keysA = Object.keys(left).sort()
  const keysB = Object.keys(b).sort()
  if (keysA.length !== keysB.length) return false
  return keysA.every((key, i) => key === keysB[i] && (left as Record<string, unknown>)[key] === b[key])
}

/**
 * Apply a reviewed name file in one transaction. Products are matched only in the shared DSLD
 * catalogue, and ingredient rows only in shared DSLD catalogue supplements (never user-owned rows).
 * Only rows whose merged name map changed are written; search_text is rebuilt for their products.
 */
export async function applyNameFile(db: Db, file: NameFile): Promise<NameFileStats> {
  return db.transaction(async (tx) => {
    await lockTranslationWrites(tx)
    const stats: NameFileStats = {
      products: 0,
      ingredients: 0,
      unmatchedProducts: [],
      unmatchedIngredients: [],
    }
    const affected = new Set<string>()

    for (const [sourceId, incoming] of Object.entries(file.supplements ?? {})) {
      const [row] = await tx
        .select({ id: supplements.id, names: supplements.names })
        .from(supplements)
        .where(and(eq(supplements.source, 'dsld'), eq(supplements.sourceId, sourceId)))
        .limit(1)
      if (!row) {
        stats.unmatchedProducts.push(sourceId)
        continue
      }
      stats.products++
      const names = mergeNames(row.names, incoming)
      if (!sameNames(row.names, names)) {
        await tx.update(supplements).set({ names, updatedAt: new Date() }).where(eq(supplements.id, row.id))
        affected.add(row.id)
      }
    }

    // one ingredient row can match several keys (its name and its form): count it once per import
    const matchedIngredients = new Set<string>()
    for (const [key, incoming] of Object.entries(file.ingredients ?? {})) {
      const byName = await tx
        .select({ id: supplementIngredients.id, supplementId: supplementIngredients.supplementId, names: supplementIngredients.names })
        .from(supplementIngredients)
        .innerJoin(supplements, eq(supplements.id, supplementIngredients.supplementId))
        .where(and(eq(supplementIngredients.name, key), eq(supplements.source, 'dsld'), isNull(supplements.ownerId)))
      const byForm = await tx
        .select({ id: supplementIngredients.id, supplementId: supplementIngredients.supplementId, formNames: supplementIngredients.formNames })
        .from(supplementIngredients)
        .innerJoin(supplements, eq(supplements.id, supplementIngredients.supplementId))
        .where(and(eq(supplementIngredients.form, key), eq(supplements.source, 'dsld'), isNull(supplements.ownerId)))
      if (!byName.length && !byForm.length) {
        stats.unmatchedIngredients.push(key)
        continue
      }
      for (const row of byName) {
        matchedIngredients.add(row.id)
        const names = mergeNames(row.names, incoming)
        if (!sameNames(row.names, names)) {
          await tx.update(supplementIngredients).set({ names }).where(eq(supplementIngredients.id, row.id))
          affected.add(row.supplementId)
        }
      }
      for (const row of byForm) {
        matchedIngredients.add(row.id)
        const formNames = mergeNames(row.formNames, incoming)
        if (!sameNames(row.formNames, formNames)) {
          await tx.update(supplementIngredients).set({ formNames }).where(eq(supplementIngredients.id, row.id))
          affected.add(row.supplementId)
        }
      }
    }
    stats.ingredients = matchedIngredients.size

    for (const id of affected) {
      const [s] = await tx
        .select({ name: supplements.name, brand: supplements.brand, names: supplements.names, searchText: supplements.searchText })
        .from(supplements)
        .where(eq(supplements.id, id))
        .limit(1)
      if (!s) continue
      const ings = await tx
        .select({ name: supplementIngredients.name, form: supplementIngredients.form, names: supplementIngredients.names, formNames: supplementIngredients.formNames })
        .from(supplementIngredients)
        .where(eq(supplementIngredients.supplementId, id))
      const searchText = supplementSearchText(s.name, s.brand, s.names, ings)
      if (searchText !== s.searchText) {
        await tx.update(supplements).set({ searchText, updatedAt: new Date() }).where(eq(supplements.id, id))
      }
    }

    return stats
  })
}
