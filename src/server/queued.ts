import type { users } from '@/db/schema'
import { DRINKS_SLOT } from '@/modules/diary/service'
import { MAX_QUEUED_MS, QUEUED_HEADER } from '@/lib/client/queuedHeader'

/**
 * When a write was really made. The offline outbox sends how long it waited on the phone, so food
 * logged in the train at noon and sent at four counts as logged at noon. As an age and not as a time:
 * a phone with a wrong clock still gets it right. Without the header it is now.
 */
export function madeAt(req: Request, now = new Date()): Date {
  const age = Number(req.headers.get(QUEUED_HEADER))
  return Number.isFinite(age) && age > 0 && age <= MAX_QUEUED_MS ? new Date(now.getTime() - age) : now
}

/**
 * The meal of a write that waited on the phone. It may have been removed on another device since: what was
 * eaten must not be refused for that, the app would drop it. It goes to the snacks, or to the last meal.
 */
export function queuedMeal<S extends string | undefined>(req: Request, user: Pick<typeof users.$inferSelect, 'settings'>, slot: S): S {
  const slots = user.settings.mealSlots
  if (!slot || slot === DRINKS_SLOT || !slots.length || !req.headers.has('x-outbox-user') || slots.some((s) => s.id === slot)) return slot
  return (slots.find((s) => s.id === 'snacks') ?? slots[slots.length - 1]).id as S
}
