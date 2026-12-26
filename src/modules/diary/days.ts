import { sql, type SQLWrapper } from 'drizzle-orm'

/** Yesterday, today and tomorrow in UTC: today is one of them everywhere on earth, and the app knows which. */
export const aroundNow = (date: SQLWrapper) => sql`${date} between (now() at time zone 'utc')::date - 1 and (now() at time zone 'utc')::date + 1`
