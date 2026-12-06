import { getDb } from '@/db'
import { repos } from '@/db/store'
import { json } from '@/server/http'

export async function GET() {
  try {
    await repos(await getDb()).appConfig.ping()
    // `app` lets the iPhone app's server picker tell an openNutrition server from any other site
    return json({ ok: true, app: 'openNutrition' })
  } catch {
    return json({ ok: false }, { status: 503 })
  }
}
