const google: IdTokenProvider = {
    name: "Google",
    issuers: ["https://accounts.google.com", "accounts.google.com"],
    jwksUrl: "https://www.googleapis.com/oauth2/v3/certs"
}

/** Verifies a Google ID token (Android Credential Manager) against the configured OAuth client IDs. */
export async function verifyGoogleIdToken(token: string, audiences: string[]) {
    if (!audiences.length) throw createError({statusCode: 503, statusMessage: "Google sign-in is not configured"})
    return verifyIdToken(token, google, audiences)
}
