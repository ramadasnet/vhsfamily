import type {AuthProvider} from "../../shared/types"

interface LoginConfig {
    appleBundleId: string
    googleAudience: string
    oauth: {
        google: {clientId: string; clientSecret: string}
        apple: {clientId: string; teamId: string; keyId: string; privateKey: string; redirectURL: string}
        microsoft: {clientId: string; clientSecret: string}
    }
}

export function googleLoginAudiences(config: LoginConfig) {
    return (config.googleAudience.trim() || config.oauth.google.clientId).split(",").map(value => value.trim()).filter(Boolean)
}

export function configuredLoginProviders(config: LoginConfig) {
    const {google, apple, microsoft} = config.oauth
    const web: AuthProvider[] = []
    if ([google.clientId, google.clientSecret].every(value => value.trim())) web.push("google")
    if ([apple.clientId, apple.teamId, apple.keyId, apple.privateKey, apple.redirectURL].every(value => value.trim())) web.push("apple")
    if ([microsoft.clientId, microsoft.clientSecret].every(value => value.trim())) web.push("microsoft")
    return {web, nativeApple: !!config.appleBundleId.trim(), nativeGoogle: googleLoginAudiences(config).length > 0}
}
