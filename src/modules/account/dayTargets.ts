// Server side of training-day targets: one resolver per request that knows which days are training
// days (weekdays, or openGym's done workouts and plan, or a day marked by hand) and adjusts that
// day's targets.
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { opengymLinks, users, type MacroTargets } from '@/db/schema'
import { adjustForDay, isTrainingDay, markDay, trainingPerWeek, withDayType, type DayTargetsConf } from '@/lib/dayTargets'
import { HttpError } from '@/server/http'
import type { User } from '@/server/session'

export type DayResolver = (
  t: MacroTargets | null,
  date: string,
) => { targets: MacroTargets | null; delta: number; training: boolean | null; scheduled: boolean | null; marked: boolean }

type OgDays = { done: Set<string>; plan: Record<string, string> } | null

async function openGymDays(db: Db, user: User, conf: DayTargetsConf): Promise<OgDays> {
  if (conf.source !== 'opengym') return null
  const [link] = await db.select({ workouts: opengymLinks.workouts, plan: opengymLinks.plan }).from(opengymLinks).where(eq(opengymLinks.userId, user.id))
  return link ? { done: new Set(link.workouts.map((w) => w.d)), plan: link.plan } : null
}

export async function dayTargetsResolver(db: Db, user: User): Promise<DayResolver> {
  const conf = user.settings.dayTargets
  if (!conf?.enabled) return (t) => ({ targets: t, delta: 0, training: null, scheduled: null, marked: false })
  const og = await openGymDays(db, user, conf)
  const perWeek = trainingPerWeek(conf, og, user.settings.profile?.trainingDays ?? 3)
  const days = user.settings.dayTypes ?? {}
  return (t, date) => {
    const scheduled = isTrainingDay(conf, date, og)
    // the week's balance stays the schedule's: a swapped day keeps the week's total, an extra one adds to it
    const training = withDayType(scheduled, days[date])
    return { ...adjustForDay(t, conf, training, perWeek, date), training, scheduled, marked: training !== scheduled }
  }
}

export const dayTypeSchema = z.object({ date: z.iso.date(), training: z.boolean().nullable() })

/** Mark one day as a training day or a rest day (or back to the schedule with null). */
export async function setDayType(db: Db, user: User, input: z.infer<typeof dayTypeSchema>): Promise<{ training: boolean; scheduled: boolean; marked: boolean }> {
  const conf = user.settings.dayTargets
  if (!conf?.enabled || conf.source === 'custom') throw new HttpError(409, 'day_types_off', 'Training days are off or follow your own week')
  const scheduled = isTrainingDay(conf, input.date, await openGymDays(db, user, conf)) === true
  const dayTypes = markDay(user.settings.dayTypes, input.date, input.training, scheduled)
  await db.update(users).set({ settings: { ...user.settings, dayTypes }, updatedAt: new Date() }).where(eq(users.id, user.id))
  const training = withDayType(scheduled, dayTypes[input.date]) === true
  return { training, scheduled, marked: training !== scheduled }
}
