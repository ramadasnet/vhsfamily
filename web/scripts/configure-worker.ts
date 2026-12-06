const file = Bun.file(".output-worker/server/wrangler.json")
const config = await file.json()
const {CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID, CLOUDFLARE_R2_BUCKET} = process.env
if (CLOUDFLARE_ACCOUNT_ID) config.account_id = CLOUDFLARE_ACCOUNT_ID
if (CLOUDFLARE_D1_DATABASE_ID) config.d1_databases[0].database_id = CLOUDFLARE_D1_DATABASE_ID
if (CLOUDFLARE_R2_BUCKET) config.r2_buckets[0].bucket_name = CLOUDFLARE_R2_BUCKET
if (process.env.VHS_worker_preview === "true") {
    config.name = "vhsfamily-local-preview"
    config.routes = []
    // A queue has a single consumer: previews import in-process instead of taking production's messages.
    delete config.queues
}
await Bun.write(file, JSON.stringify(config, null, 2) + "\n")
