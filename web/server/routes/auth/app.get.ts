/**
 * Entry point of the desktop app sign-in: `/auth/app`.
 * Logged-in users go straight to the code handoff; everyone else is flagged
 * (cookie) so the next OAuth round-trip returns here instead of the app.
 * An optional `state` from the app is kept in a cookie and echoed in the deep
 * link, so the app can reject handoffs it did not start.
 */
export default defineEventHandler(async (event) => {
  const state = getQuery(event).state
  if (typeof state === 'string' && /^[A-Za-z0-9._~-]{8,128}$/.test(state)) {
    setCookie(event, APP_STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: 'lax',
      secure: !import.meta.dev,
      path: '/',
      maxAge: 15 * 60
    })
  }
  const session = await getUserSession(event)
  if (!session.user) {
    beginAppLogin(event)
    return sendRedirect(event, '/login')
  }
  return sendRedirect(event, '/auth/app/done')
})
