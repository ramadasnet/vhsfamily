const apple: IdTokenProvider = {name: "Apple", issuers: ["https://appleid.apple.com"], jwksUrl: "https://appleid.apple.com/auth/keys"}

/** Verifies Apple's signature and required identity claims before trusting a profile. */
export function verifyAppleIdentityToken(token: string, audience: string) {
    return verifyIdToken(token, apple, [audience])
}
