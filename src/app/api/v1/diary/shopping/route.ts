import { z } from 'zod'
import { repos } from '@/db/store'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

/**
 * A shopping list from planned days: every food of the range added up by weight or volume.
 * Entries without a weight (a "1 portion" quick entry) are listed with how often they appear.
 */
export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const q = new URL(req.url).searchParams
  const day = z.iso.date()
  const from = day.parse(q.get('from'))
  const to = day.parse(q.get('to'))
  const rows = await repos(db).diary.shoppingList(user.id, from, to)
  return json({ from, to, items: rows.map((r) => ({ name: r.name, foodId: r.foodId, unit: r.unit, quantity: r.quantity === null ? null : Math.round(Number(r.quantity)), times: r.times })) })
})
