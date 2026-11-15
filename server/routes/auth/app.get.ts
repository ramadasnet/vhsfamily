/**
 * Entry point of the desktop app sign-in: `/auth/app`.
 * Logged-in users go straight to the code handoff; everyone else is flagged
 * (cookie) so the next OAuth round-trip returns here instead of the app.
 */
export default defineEventHandler(async (event) => {
  const session = await getUserSession(event)
  if (!session.user) {
    beginAppLogin(event)
    return sendRedirect(event, '/login')
  }
  return sendRedirect(event, '/auth/app/done')
})
