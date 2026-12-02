import {and, eq, isNotNull, sum} from "drizzle-orm"

/**
 * Daily cron (0 2 * * *): reports each Premium family's stored bytes to
 * Creem's storage meter. The meter averages the `gb` property, so exactly one
 * snapshot per family per UTC day is sent, including families at 0 GB.
 */
export default defineTask<{skipped?: boolean; families?: number; day?: string}>({
    meta: {
        name: "billing:storage",
        description: "Report daily storage usage to Creem"
    },
    async run({payload}) {
        if (!creemEnabled()) return {result: {skipped: true}}

        const cfg = useRuntimeConfig().creem
        const rows = await db
            .select({
                familyId: tables.families.id,
                customerId: tables.families.billingCustomerId,
                bytes: sum(tables.videos.sizeBytes)
            })
            .from(tables.families)
            .leftJoin(tables.videos, and(eq(tables.videos.familyId, tables.families.id), eq(tables.videos.status, "ready")))
            .where(and(eq(tables.families.plan, "premium"), isNotNull(tables.families.billingCustomerId)))
            .groupBy(tables.families.id)

        const day = typeof payload.day === "string" ? payload.day : now().toISOString().slice(0, 10)
        const events = rows.map((row) => ({
            name: cfg.storageEventName,
            customer_id: row.customerId!,
            event_id: `storage:${row.familyId}:${day}`,
            timestamp: now().toISOString(),
            properties: {gb: Math.round((Number(row.bytes ?? 0) / GB) * 1000) / 1000}
        }))

        await ingestUsageEvents(events)
        return {result: {families: events.length, day}}
    }
})
