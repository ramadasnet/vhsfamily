import { eq } from 'drizzle-orm'
import { isLocale, type Locale } from '~~/shared/i18n'
import type { SessionUser } from '~~/shared/types'

// Saves user-level preferences. Today: the UI language, mirrored into the session
// so SSR can resolve it without a database read.
export default defineEventHandler(async (event): Promise<SessionUser> => {
  const { user } = await requireUser(event)
  const body = await readBody<{ locale?: string | null }>(event)

  const locale = body?.locale ?? null
  if (locale !== null && !isLocale(locale)) {
    throw createError({ statusCode: 400, statusMessage: 'Unsupported locale' })
  }

  await db.update(tables.users).set({ locale }).where(eq(tables.users.id, user.id))

  const fresh: SessionUser = { ...toSessionUser(user), locale: locale as Locale | null }
  await setUserSession(event, { user: fresh })

  return fresh
})
