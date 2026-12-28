import { getDb } from '@/db'
import { ceremonySchema, signupVerify, storePasskey } from '@/modules/account/passkeys'
import { createAccount } from '@/modules/account/service'
import { body, json, route } from '@/server/http'
import { createBrowserSession } from '@/server/oidc'
import { publicUser, sessionCookie, setupCookie } from '@/server/session'

/** Step 2 of a passkey sign-up: the new passkey in, a new account without a password out. */
export const POST = route(async (req) => {
  const input = await body(req, ceremonySchema)
  const db = await getDb()
  const { pending, cred } = await signupVerify(input)
  const { user, ...s } = await createBrowserSession(db, req, async tx => {
    const user = await createAccount(tx, { id: pending.userId, email: pending.email, displayName: pending.displayName, locale: pending.locale, invite: pending.invite, passwordHash: null })
    await storePasskey(tx, user.id, cred)
    return user
  })
  return json(
    { user: publicUser(user) },
    { status: 201, headers: [['set-cookie', sessionCookie(s.token, s.expiresAt)], ['set-cookie', setupCookie(true)]] },
  )
})
