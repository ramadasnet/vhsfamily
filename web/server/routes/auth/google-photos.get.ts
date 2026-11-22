import { GOOGLE_PHOTOS_PROVIDER, GOOGLE_PHOTOS_SCOPE } from '../../utils/imports/google-photos'

/**
 * Second Google consent screen, specifically for the Google Photos Picker
 * scope. Kept separate from login so users only grant photo access when they
 * actually want to import. Register `<site>/auth/google-photos` as an
 * additional redirect URI on the same Google OAuth client.
 */
export default defineOAuthGoogleEventHandler({
  config: {
    scope: ['openid', 'email', GOOGLE_PHOTOS_SCOPE],
    authorizationParams: {
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
    },
  },
  async onSuccess(event, { user, tokens }) {
    const session = await getUserSession(event)
    if (!session.user) return sendRedirect(event, '/login')

    await upsertOAuthAccount(session.user.id, {
      provider: GOOGLE_PHOTOS_PROVIDER,
      providerAccountId: String(user.sub),
      email: user.email ?? null,
      name: user.name ?? '',
      avatarUrl: null,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresIn: tokens.expires_in,
      scope: tokens.scope,
    })
    return sendRedirect(event, '/import/google-photos')
  },
  onError(event, error) {
    console.error('Google Photos OAuth error:', error)
    return sendRedirect(event, '/import/google-photos?error=denied')
  },
})
