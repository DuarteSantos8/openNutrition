// Deleting (permission nutrition:delete) and changing targets (permission targets:write). Deletes
// need confirm: true, check every id first and remove all or nothing, and answer with what was
// removed, so the assistant can put it back with log_quick_entry or log_foods if asked.
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { diaryEntries } from '@/db/schema'
import { patchTargetsFrom, targetsFor } from '@/modules/account/service'
import { deleteSavedMeal, listSavedMeals } from '@/modules/diary/service'
import { notFound } from '@/server/http'
import { todayOf } from '../context'
import { dateInput, resolveDate } from '../dates'
import { ToolError } from '../result'
import { defineTool, type ToolAnnotations } from '../tool'
import { entryOut, idInput, targetsIn, targetsOut, TARGET_FIELD_NAMES } from './shape'
import { dayAfterSafe, once, requestId } from './write'

const DELETE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }
const confirm = z.literal(true).describe('Must be true: ask the person before deleting')

export const deleteEntriesTool = defineTool({
  name: 'delete_diary_entries',
  title: 'Delete diary entries',
  description:
    'Delete logged entries by id (from get_day), for example a meal logged twice by mistake. Ask the person first. All ids must be theirs or nothing is deleted. Answers with the deleted entries and the new totals of those days.',
  scope: 'nutrition:delete',
  annotations: DELETE,
  input: z.object({ ids: z.array(z.string().max(100).transform((s) => s.toLowerCase())).min(1).max(20), confirm, request_id: requestId }),
  run: async (ctx, input) =>
    once(ctx, 'delete_diary_entries', input, async (c) => {
      const ids = [...new Set(input.ids)]
      if (!ids.every((id) => z.uuid().safeParse(id).success)) throw notFound('entry')
      // one statement decides what is deleted: an entry another request removed meanwhile stops the lot
      const gone = await c.db.transaction(async (tx) => {
        const rows = await tx.delete(diaryEntries).where(and(eq(diaryEntries.userId, c.user.id), inArray(diaryEntries.id, ids))).returning()
        if (rows.length !== ids.length) throw notFound('entry')
        return rows
      })
      const rows = ids.map((id) => gone.find((r) => r.id === id)!)
      const dates = [...new Set(rows.map((r) => r.date))].sort()
      // one day after the other: the summaries share the transaction of a request_id
      const days: Record<string, unknown>[] = []
      for (const date of dates) {
        const d = await dayAfterSafe(c, date)
        days.push(d.day ?? { date, day_note: 'Deleted. The day totals could not be read just now; call get_day for them.' })
      }
      return { deleted: rows.map((e) => entryOut(e, true)), days }
    }),
})

export const deleteSavedMealTool = defineTool({
  name: 'delete_saved_meal',
  title: 'Delete a saved meal',
  description: 'Delete one of the person\'s saved meals (the diary entries logged from it stay). Ask the person first.',
  scope: 'nutrition:delete',
  annotations: DELETE,
  input: z.object({ id: idInput('saved meal'), confirm, request_id: requestId }),
  run: async (ctx, input) =>
    once(ctx, 'delete_saved_meal', input, async (c) => {
      const m = (await listSavedMeals(c.db, c.user.id)).find((x) => x.id === input.id)
      if (!m) throw notFound('saved meal')
      await deleteSavedMeal(c.db, c.user.id, m.id)
      return { deleted: { id: m.id, name: m.name, item_count: m.items.length } }
    }),
})

export const updateTargetsTool = defineTool({
  name: 'update_targets',
  title: 'Change daily targets',
  description:
    'Change the daily nutrition targets: only the targets named change, null removes one. They apply from effective_from (default today) on, also to later target changes. Training-day adjustments keep working on top. Confirm the new numbers with the person first.',
  scope: 'targets:write',
  // dated back, it rewrites target history (past adherence changes): destructive in that sense
  // not idempotent: without effective_from the same call means "from today", and today moves at midnight
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  input: z.object({
    ...Object.fromEntries(TARGET_FIELD_NAMES.map((f) => [f, z.number().min(0).nullable().optional()])),
    effective_from: dateInput.optional(),
    confirm: z.boolean().optional().describe('Required (true) when effective_from is before today: past days are judged by the new targets'),
  }),
  run: async (ctx, input) => {
    const patch = targetsIn(input as Record<string, number | null | undefined>)
    if (!Object.keys(patch).length) throw new ToolError('nothing_to_change', `Name at least one of: ${TARGET_FIELD_NAMES.join(', ')}`)
    const from = resolveDate(input.effective_from as string | undefined, ctx)
    if (from < todayOf(ctx).date && input.confirm !== true)
      throw new ToolError('confirm_required', 'This changes targets for days that have passed (and every later target version). Ask the person, then call again with confirm: true.')
    const before = (await targetsFor(ctx.db, ctx.user, from)).base
    const after = await patchTargetsFrom(ctx.db, ctx.user.id, from, patch)
    return { saved: true, effective_from: from, before: targetsOut(before), targets: targetsOut(after.targets), changed_versions: after.changed }
  },
})

export const DELETE_TOOLS = [deleteEntriesTool, deleteSavedMealTool, updateTargetsTool]
