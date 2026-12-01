import {createHash} from "node:crypto"
import {getSettings} from "./settings"

export function d1Connection(config = getSettings()) {
    return {
        accountId: config.cloudflare.account.id,
        databaseId: config.d1.database.id,
        token: config.d1.api.token || config.sharedCloudflareToken
    }
}

export function r2Connection(config = getSettings()) {
    const accountId = config.cloudflare.account.id
    const featureToken = config.r2.api.token.value
    const token = featureToken || config.sharedCloudflareToken
    const accessKeyId = featureToken ? config.r2.api.token.id : config.cloudflare.api.token.id
    if (!accountId || !token || !accessKeyId) return null
    return {
        endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
        bucket: config.r2.bucket,
        region: "auto",
        accessKeyId,
        secretAccessKey: createHash("sha256").update(token).digest("hex")
    }
}
