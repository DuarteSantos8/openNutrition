import { libraryTemplate } from '@/lib/import/library'
import { withUser } from '@/server/api'
import { route } from '@/server/http'

/** The library file to fill in: own recipes and foods, with an example of each. */
export const GET = route(async (req) => {
  const { user } = await withUser(req)
  // the mark in front tells Excel it is UTF-8
  return new Response('\uFEFF' + libraryTemplate(user.locale), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="opennutrition-library.csv"', 'cache-control': 'no-store' },
  })
})
