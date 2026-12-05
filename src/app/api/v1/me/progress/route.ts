import { repos } from '@/db/store'
import { candidates } from '@/modules/integration/opengym'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

/** What a new account has set up so far, for the "getting started" card. Counts only, cheap. */
export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const p = await repos(db).account.progress(user.id)
  const s = user.settings
  return json({
    logged: p.entries > 0,
    loggedDays: p.days,
    weighedIn: p.weights > 0,
    passkey: p.passkeys > 0,
    reminder: !!(s.waterReminders?.enabled || s.supplementReminders || s.logReminder?.enabled || s.weeklySummary || s.weighInReminder?.enabled || s.proteinNudge?.enabled),
    imported: p.imports > 0,
    // the openGym step only where an openGym may live (configured, or gym./opengym. next to this server)
    opengym: p.opengym > 0 ? 'linked' : candidates().length ? 'available' : null,
  })
})
