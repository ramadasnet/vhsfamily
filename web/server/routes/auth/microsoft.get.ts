export default defineOAuthMicrosoftEventHandler({
  config: {
    scope: ['User.Read', 'openid', 'email', 'profile'],
  },
  async onSuccess(event, { user, tokens }) {
    const email: string | null = user.mail || user.userPrincipalName || null
    await signInWithProvider(event, {
      provider: 'microsoft',
      providerAccountId: String(user.id),
      email: email && email.includes('@') ? email : null,
      name: user.displayName || user.givenName || email || 'Microsoft user',
      avatarUrl: null,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresIn: tokens.expires_in,
      scope: tokens.scope,
    })
    return sendRedirect(event, postSignInRedirect(event))
  },
  onError(event, error) {
    console.error('Microsoft OAuth error:', error)
    return sendRedirect(event, '/login?error=microsoft')
  },
})
