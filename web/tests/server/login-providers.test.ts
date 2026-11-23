import {expect, test} from "bun:test"
import {configuredLoginProviders} from "../../server/utils/login-providers"

const config = {
    appleBundleId: "",
    googleAudience: "",
    oauth: {
        google: {clientId: "", clientSecret: ""},
        apple: {clientId: "", keyId: "", teamId: "", privateKey: "", redirectURL: ""},
        microsoft: {clientId: "", clientSecret: ""}
    }
}

test("reports no providers when credentials are missing", () => {
    expect(configuredLoginProviders(config)).toEqual({web: [], nativeApple: false, nativeGoogle: false})
})

test("keeps incomplete browser credentials separate from native sign-in", () => {
    expect(configuredLoginProviders({
        ...config,
        appleBundleId: "com.example.app",
        googleAudience: "android-client",
        oauth: {
            ...config.oauth,
            google: {...config.oauth.google, clientId: "web-client"},
            apple: {clientId: "services-id", keyId: "key-id", teamId: "team", privateKey: "private-key", redirectURL: " "}
        }
    })).toEqual({web: [], nativeApple: true, nativeGoogle: true})
})

test("reports fully configured web providers in display order without leaking credentials", () => {
    expect(configuredLoginProviders({
        ...config,
        oauth: {
            google: {clientId: "google-client", clientSecret: "google-secret"},
            apple: {clientId: "services-id", keyId: "key-id", teamId: "team", privateKey: "private-key", redirectURL: "https://example.com/auth/apple"},
            microsoft: {clientId: "microsoft-client", clientSecret: "microsoft-secret"}
        }
    })).toEqual({web: ["google", "apple", "microsoft"], nativeApple: false, nativeGoogle: true})
})
