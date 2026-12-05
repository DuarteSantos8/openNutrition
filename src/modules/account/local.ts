// LOGIN_REQUIRED=false: a server without sign-in. There is exactly one user, the "local user":
// the admin that already exists (the oldest one), or a fresh account made on the first request.
// It has no password, so nobody can sign in to it from outside by guessing one.
import type { Db } from '@/db'
import { repos } from '@/db/store'
import type { User } from '@/server/session'
import { DEFAULT_SETTINGS } from './service'

/** Not a real address: `.invalid` never resolves (RFC 2606). */
export const LOCAL_EMAIL = 'local@opennutrition.invalid'

let cachedId: string | null = null

export async function localUser(db: Db): Promise<User> {
  const account = repos(db).account
  if (cachedId) {
    const u = await account.byId(cachedId)
    if (u) return u
    cachedId = null
  }
  // an existing server that switches sign-in off keeps its data: the first admin is "you"
  let u = await account.firstAdminOrOldest()
  if (!u) {
    await account.createUserIfAbsent({ email: LOCAL_EMAIL, passwordHash: null, displayName: 'You', role: 'admin', locale: 'en', settings: { ...DEFAULT_SETTINGS } })
    u = await account.firstAdminOrOldest()
  }
  if (!u) throw new Error('the local user could not be made')
  cachedId = u.id
  return u
}

/** Tests switch databases between cases. */
export function resetLocalUser() {
  cachedId = null
}
