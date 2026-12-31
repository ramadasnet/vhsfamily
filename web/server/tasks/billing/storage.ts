import {and, eq, isNotNull, sum} from "drizzle-orm"

/**
 * Reports one daily snapshot per Premium family to Creem's storage meter,
 * including families at 0 GB. A failed run releases the UTC-day claim so the
 * scheduler can retry.
 */
export default defineTask<{skipped?: boolean; families?: number; day?: string}>({
    meta: {
        name: "billing:storage",
        description: "Report daily storage usage to Creem"
    },
    async run({payload}) {
        if (import.meta.preset === "cloudflare-module") await initWorkerConfig()
        if (!creemEnabled()) return {result: {skipped: true}}

        const day = typeof payload.day === "string" ? payload.day : now().toISOString().slice(0, 10)
        const claim = await db.insert(tables.billingStorageRuns).values({day}).onConflictDoNothing().returning()
        if (!claim.length) return {result: {skipped: true}}
        try {
            return {result: {families: await reportStorage(day), day}}
        } catch (error) {
            await db.delete(tables.billingStorageRuns).where(eq(tables.billingStorageRuns.day, day))
            throw error
        }
    }
})

async function reportStorage(day: string) {
    const cfg = publicRuntimeConfig().creem
    const rows = await db
        .select({
            familyId: tables.families.id,
            customerId: tables.families.billingCustomerId,
            bytes: sum(tables.videos.sizeBytes),
            music: musicBytes(tables.families.id)
        })
        .from(tables.families)
        .leftJoin(tables.videos, and(eq(tables.videos.familyId, tables.families.id), eq(tables.videos.status, "ready")))
        .where(and(eq(tables.families.plan, "premium"), isNotNull(tables.families.billingCustomerId)))
        .groupBy(tables.families.id)

    const events = rows.map((row) => ({
        name: cfg.storageEventName,
        customer_id: row.customerId!,
        event_id: `storage:${row.familyId}:${day}`,
        timestamp: now().toISOString(),
        properties: {gb: Math.round(((Number(row.bytes ?? 0) + Number(row.music)) / GB) * 1000) / 1000}
    }))

    await ingestUsageEvents(events)
    return events.length
}
