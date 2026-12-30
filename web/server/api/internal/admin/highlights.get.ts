import {and, count, desc, eq, gte, inArray, isNotNull, sql} from "drizzle-orm"
import type {AdminHighlights} from "~~/shared/types/admin"

const WINDOW_MS = 90 * 86_400_000

/** Health and cost of the cloud films. Counts and amounts only: nothing about a single film, album or family. */
export default defineEventHandler(async (event): Promise<AdminHighlights> => {
    await requireAdmin(event)
    const {highlightJobs: jobs, highlightUsage: usage} = tables
    const cfg = highlightSettings()
    const month = highlightMonth()
    const since = new Date(Date.now() - WINDOW_MS)
    const [states, errors, [runs], [slowest]] = await Promise.all([
        db.select({state: jobs.state, n: count()}).from(jobs).where(gte(jobs.updatedAt, since)).groupBy(jobs.state),
        db.select({error: jobs.error, n: count()}).from(jobs).where(and(isNotNull(jobs.error), gte(jobs.updatedAt, since))).groupBy(jobs.error).orderBy(desc(count())),
        db.select({
            films: sql<number>`coalesce(sum(${usage.kind} = 'film' and ${usage.counted}), 0)`,
            edits: sql<number>`coalesce(sum(${usage.kind} = 'edit' and ${usage.counted}), 0)`,
            failed: sql<number>`coalesce(sum(not ${usage.counted}), 0)`,
            spent: sql<number>`coalesce(sum(${usage.cost}), 0)`,
            reserved: sql<number>`coalesce(sum(max(${usage.reserved} - ${usage.cost}, 0)), 0)`,
            dearest: sql<number>`coalesce(max(${usage.cost}), 0)`
        }).from(usage).where(eq(usage.month, month)),
        db.select({waiting: sql<number | null>`min(${jobs.updatedAt})`}).from(jobs).where(inArray(jobs.state, [...ACTIVE_HIGHLIGHTS]))
    ])
    const dollars = (micros: unknown) => Number(micros) / 1_000_000
    return {
        enabled: !!cfg?.enabled,
        month,
        states: Object.fromEntries(states.map((row) => [row.state, row.n])),
        errors: Object.fromEntries(errors.map((row) => [row.error!, row.n])),
        oldestSignOfLife: slowest?.waiting ?? null,
        runs: {films: Number(runs!.films), edits: Number(runs!.edits), withoutFilm: Number(runs!.failed)},
        cost: {spent: dollars(runs!.spent), reserved: dollars(runs!.reserved), highestRun: dollars(runs!.dearest), monthlyLimit: cfg?.budget.monthly ?? 0}
    }
})
