export default defineOAuthGoogleEventHandler({
  config: {
    scope: ['openid', 'email', 'profile'],
  },
  async onSuccess(event, { user, tokens }) {
    await signInWithProvider(event, {
      provider: 'google',
      providerAccountId: String(user.sub),
      email: user.email_verified ? (user.email ?? null) : null,
      name: user.name || user.given_name || user.email || 'Google user',
      avatarUrl: user.picture ?? null,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresIn: tokens.expires_in,
      scope: tokens.scope,
    })
    return sendRedirect(event, postSignInRedirect(event))
  },
  onError(event, error) {
    console.error('Google OAuth error:', error)
    return sendRedirect(event, '/login?error=google')
  },
})
