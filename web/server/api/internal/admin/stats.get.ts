import {count, desc, eq, gte, ne, sql, sum} from "drizzle-orm"
import type {AdminStats} from "~~/shared/types/admin"

export default defineEventHandler(async (event): Promise<AdminStats> => {
    await requireAdmin(event)
    const at = Date.now()
    const start = new Date(at)
    start.setUTCHours(0, 0, 0, 0)
    start.setUTCDate(start.getUTCDate() - 29)
    const [families, users, premium, videos, albums, storage, jobs, latestUsers, latestFamilies, userSignups, familySignups, [recentUsers], [recentFamilies]] = await Promise.all([
        db.select({n: count()}).from(tables.families),
        db.select({n: count()}).from(tables.users),
        db.select({n: count()}).from(tables.families).where(eq(tables.families.plan, "premium")),
        db.select({n: count()}).from(tables.videos),
        db.select({n: count()}).from(tables.albums),
        db.select({bytes: sum(tables.videos.sizeBytes), music: musicBytes()}).from(tables.videos).where(ne(tables.videos.status, "failed")),
        db.select({n: count()}).from(tables.aiJobs),
        db.select().from(tables.users).orderBy(desc(tables.users.createdAt), tables.users.id).limit(5),
        db.select().from(tables.families).orderBy(desc(tables.families.createdAt), tables.families.id).limit(5),
        db.select({date: sql<string>`strftime('%Y-%m-%d', ${tables.users.createdAt} / 1000, 'unixepoch')`, n: count()}).from(tables.users).where(gte(tables.users.createdAt, start)).groupBy(sql`strftime('%Y-%m-%d', ${tables.users.createdAt} / 1000, 'unixepoch')`),
        db.select({date: sql<string>`strftime('%Y-%m-%d', ${tables.families.createdAt} / 1000, 'unixepoch')`, n: count()}).from(tables.families).where(gte(tables.families.createdAt, start)).groupBy(sql`strftime('%Y-%m-%d', ${tables.families.createdAt} / 1000, 'unixepoch')`),
        db.select({week: sql<number>`coalesce(sum(case when ${tables.users.createdAt} >= ${at - 7 * 86400000} then 1 else 0 end), 0)`, month: count()}).from(tables.users).where(gte(tables.users.createdAt, new Date(at - 30 * 86400000))),
        db.select({week: sql<number>`coalesce(sum(case when ${tables.families.createdAt} >= ${at - 7 * 86400000} then 1 else 0 end), 0)`, month: count()}).from(tables.families).where(gte(tables.families.createdAt, new Date(at - 30 * 86400000)))
    ])
    return {
        totals: {families: families[0]?.n ?? 0, users: users[0]?.n ?? 0, premiumFamilies: premium[0]?.n ?? 0, videos: videos[0]?.n ?? 0, albums: albums[0]?.n ?? 0, storageBytes: Number(storage[0]?.bytes ?? 0) + Number(storage[0]?.music ?? 0), aiJobs: jobs[0]?.n ?? 0},
        signups: {last7Days: {users: Number(recentUsers?.week ?? 0), families: Number(recentFamilies?.week ?? 0)}, last30Days: {users: recentUsers?.month ?? 0, families: recentFamilies?.month ?? 0}},
        dailySignups: Array.from({length: 30}, (_, i) => {
            const date = new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10)
            return {date, users: userSignups.find((r) => r.date === date)?.n ?? 0, families: familySignups.find((r) => r.date === date)?.n ?? 0}
        }),
        latestUsers: await Promise.all(latestUsers.map(toAdminUser)),
        latestFamilies: await Promise.all(latestFamilies.map(toAdminFamily)),
        billingEnabled: creemEnabled()
    }
})
