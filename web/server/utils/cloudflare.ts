import {createHash} from "node:crypto"
import {getSettings} from "./settings"

export function d1Connection(config = getSettings()) {
    return {
        accountId: config.VHS_CLOUDFLARE_ACCOUNT_ID,
        databaseId: config.VHS_D1_DATABASE_ID,
        token: config.VHS_D1_API_TOKEN || config.CLOUDFLARE_API_TOKEN
    }
}

export function r2Connection(config = getSettings()) {
    const accountId = config.VHS_CLOUDFLARE_ACCOUNT_ID
    const featureToken = config.VHS_R2_API_TOKEN
    const token = featureToken || config.CLOUDFLARE_API_TOKEN
    const accessKeyId = featureToken ? config.VHS_R2_API_TOKEN_ID : config.VHS_CLOUDFLARE_API_TOKEN_ID
    if (!accountId || !token || !accessKeyId) return null
    return {
        endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
        bucket: config.VHS_R2_BUCKET || "vhsfamily-media",
        region: "auto",
        accessKeyId,
        secretAccessKey: createHash("sha256").update(token).digest("hex")
    }
}
