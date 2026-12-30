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
// Cloud highlights need a second Worker and a queue. Naming ones that don't exist makes a deploy fail, so they are opt-in.
if (process.env.VHS_build_highlights === "true") {
    const {default: service} = await import("../../highlights/wrangler.jsonc")
    const queue = "vhsfamily-highlights"
    config.services = [...(config.services ?? []), {binding: "HIGHLIGHTS", service: service.name}]
    config.queues = {
        producers: [...(config.queues?.producers ?? []), {binding: "HIGHLIGHT_STEPS", queue}],
        consumers: [...(config.queues?.consumers ?? []), {queue, max_batch_size: 1, max_batch_timeout: 0, max_retries: 3, max_concurrency: 10}]
    }
    // The service reads and writes the same bucket as the app. Workers AI has no local runtime, so previews omit it.
    const {ai, ...rest} = service
    const account = config.account_id ? {account_id: config.account_id} : {}
    const media = [{...service.r2_buckets[0], bucket_name: config.r2_buckets[0].bucket_name}]
    await Bun.write("../highlights/wrangler.json", JSON.stringify({...rest, ...(process.env.VHS_worker_preview === "true" ? {} : {ai}), ...account, r2_buckets: media}, null, 2) + "\n")
}
await Bun.write(file, JSON.stringify(config, null, 2) + "\n")
