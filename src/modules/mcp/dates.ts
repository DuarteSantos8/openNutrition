// Dates as assistants say them: "today", "yesterday" or YYYY-MM-DD, in the person's time zone.
import { z } from 'zod'
import { todayOf, type ToolCtx } from './context'

export const dateInput = z
  .string()
  .regex(/^(today|yesterday|\d{4}-\d{2}-\d{2})$/, 'Use YYYY-MM-DD, "today" or "yesterday"')
  .describe('A day: YYYY-MM-DD, or "today" / "yesterday" in the person\'s own time zone')

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(date + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10)
}

export class DateError extends Error {}

/** A YYYY-MM-DD for the input; undefined means today. */
export function resolveDate(input: string | undefined, ctx: ToolCtx): string {
  const today = todayOf(ctx).date
  if (input === undefined || input === 'today') return today
  if (input === 'yesterday') return addDays(today, -1)
  const ok = z.iso.date().safeParse(input)
  if (!ok.success || input < '1990-01-01' || input > addDays(today, 400)) throw new DateError(`${input} is not a day that can be used`)
  return input
}

/** Days from..to inclusive. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1
}
