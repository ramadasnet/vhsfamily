/**
 * Development-only sign-in that skips OAuth so the app can be exercised
 * locally without provider credentials. Never active in production builds.
 *
 *   /auth/dev?name=Igor&email=igor@example.com
 */
export default defineEventHandler(async (event) => {
  if (!import.meta.dev && process.env.VHS_WORKER_PREVIEW !== 'true') {
    throw createError({ statusCode: 404, statusMessage: 'Not found' })
  }
  const q = getQuery(event)
  const name = String(q.name || 'Dev User')
  const email = String(q.email || `${name.toLowerCase().replace(/\s+/g, '.')}@example.dev`)

  await signInWithProvider(event, {
    provider: 'dev',
    providerAccountId: email,
    email,
    name,
    avatarUrl: null,
  })
  return sendRedirect(event, postSignInRedirect(event))
})
