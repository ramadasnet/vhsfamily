export default defineOAuthXEventHandler({
  config: {
    scope: ['users.read', 'tweet.read'],
  },
  async onSuccess(event, { user, tokens }) {
    // X does not expose the e-mail address without elevated API access.
    await signInWithProvider(event, {
      provider: 'x',
      providerAccountId: String(user.id),
      email: null,
      name: user.name || (user.username ? `@${user.username}` : 'X user'),
      avatarUrl: user.profile_image_url?.replace('_normal', '') ?? null,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresIn: tokens.expires_in,
      scope: tokens.scope,
    })
    return sendRedirect(event, postSignInRedirect(event))
  },
  onError(event, error) {
    console.error('X OAuth error:', error)
    return sendRedirect(event, '/login?error=x')
  },
})
