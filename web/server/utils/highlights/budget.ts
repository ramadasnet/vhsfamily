import {and, eq, exists, inArray, isNull, sql, type SQL} from "drizzle-orm"
import {families, highlightConsents, highlightJobs as jobs, highlightUsage as usage, type HighlightJob} from "../../db/schema"
import {toMicros, type HighlightSettings} from "./settings"

/**
 * Allowance and money. Every run (a film or a re-edit of it) has one row in `highlight_usage`, inserted by a
 * single statement that checks every limit, so parallel requests can't pass them. While a run is active its row
 * reserves the most it may still cost; the run is stopped before it costs more (see steps.ts).
 * Only what making films costs is counted: container time and AI calls. Storing and streaming them, and the
 * website itself, are not part of it.
 */

/** States of a film in the making. */
export const ACTIVE_HIGHLIGHTS = ["queued", "looking", "choosing", "rendering"] as const

/** A run isn't worth starting when less than this is left of its film's budget. */
const LEAST_MICROS = 20_000

export type RefusedReason = "limit" | "budget" | "busy"

/** UTC month, `2026-12`. */
export const highlightMonth = (at = now()) => at.toISOString().slice(0, 7)

export const highlightRunId = (job: Pick<HighlightJob, "id" | "run">) => `${job.id}:${job.run}`

/** What active runs may still cost counts as spent. */
const committed = (where: SQL) => sql`(select coalesce(sum(max(cost, reserved)), 0) from ${usage} where ${where})`

/** Spent on a film by all of its runs, in micros. */
export const spentOnFilm = (jobId: string) => sql<number>`(select coalesce(sum(cost), 0) from ${usage} where job_id = ${jobId})`

type Run = {jobId: string; run: number; familyId: string; albumId: string; userId: string}

/** The statement that books a run, in the batch that changes the film. It inserts nothing when a limit is reached, the family is being deleted, or `only` doesn't hold. */
export function bookRun(run: Run, cfg: HighlightSettings, only: SQL = sql`1`) {
    const month = highlightMonth()
    const kind = run.run === 1 ? "film" : "edit"
    const reserve = sql`(${toMicros(cfg.budget.film)} - ${spentOnFilm(run.jobId)})`
    const used = kind === "film"
        ? sql`(select count(*) from ${usage} where kind = 'film' and counted and month = ${month} and album_id = ${run.albumId} and user_id = ${run.userId}) < ${cfg.limit.films}`
        : sql`(select count(*) from ${usage} where kind = 'edit' and counted and job_id = ${run.jobId}) < ${cfg.limit.edits}`
    const familyLeft = cfg.budget.family > 0
        ? sql`${committed(sql`month = ${month} and family_id = ${run.familyId}`)} + ${reserve} <= ${toMicros(cfg.budget.family)}`
        : sql`1`
    const active = exists(db.select({id: families.id}).from(families).where(and(eq(families.id, run.familyId), isNull(families.deletingAt))))
    const agreed = exists(db.select({userId: highlightConsents.userId}).from(highlightConsents)
        .where(and(eq(highlightConsents.userId, run.userId), eq(highlightConsents.version, cfg.consent.version))))
    // Same order as the columns in the schema.
    return db.insert(usage).select(sql`
        select ${highlightRunId({id: run.jobId, run: run.run})}, ${run.jobId}, ${kind}, ${month}, ${run.familyId}, ${run.albumId}, ${run.userId}, 1, 0, ${reserve}, ${Date.now()}
        where ${only} and ${active} and ${agreed} and ${used} and ${reserve} >= ${LEAST_MICROS} and ${familyLeft}
          and ${committed(sql`month = ${month}`)} + ${reserve} <= ${toMicros(cfg.budget.monthly)}
    `).returning({id: usage.id})
}

/** Why `bookRun` refused, for the person asking. `busy`: only money reserved by films in the making stands in the way. */
export async function refusedBecause(run: Run, cfg: HighlightSettings): Promise<RefusedReason> {
    const month = highlightMonth()
    if (run.run === 1 ? await filmsLeft(run, cfg) <= 0 : await editsLeft([run.jobId], cfg).then((left) => left(run.jobId) <= 0)) return "limit"
    const [spent] = await db.select({
        film: sql<number>`coalesce(sum(case when ${usage.jobId} = ${run.jobId} then ${usage.cost} else 0 end), 0)`,
        family: sql<number>`coalesce(sum(case when ${usage.familyId} = ${run.familyId} and ${usage.month} = ${month} then ${usage.cost} else 0 end), 0)`,
        all: sql<number>`coalesce(sum(case when ${usage.month} = ${month} then ${usage.cost} else 0 end), 0)`
    }).from(usage)
    const film = toMicros(cfg.budget.film) - Number(spent!.film)
    const over = film < LEAST_MICROS
        || cfg.budget.family > 0 && Number(spent!.family) + film > toMicros(cfg.budget.family)
        || Number(spent!.all) + film > toMicros(cfg.budget.monthly)
    return over ? "budget" : "busy"
}

/** Films this member can still make of this album this month. */
export async function filmsLeft(who: Pick<Run, "albumId" | "userId">, cfg: HighlightSettings): Promise<number> {
    const [row] = await db.select({n: sql<number>`count(*)`}).from(usage)
        .where(and(eq(usage.kind, "film"), eq(usage.counted, true), eq(usage.month, highlightMonth()), eq(usage.albumId, who.albumId), eq(usage.userId, who.userId)))
    return Math.max(0, cfg.limit.films - Number(row!.n))
}

/** Spent by everyone this month, in micros. */
export async function spentThisMonth(): Promise<number> {
    const [row] = await db.select({cost: sql<number>`coalesce(sum(${usage.cost}), 0)`}).from(usage).where(eq(usage.month, highlightMonth()))
    return Number(row!.cost)
}

/** Looks up the re-edits left for each of these films. */
export async function editsLeft(jobIds: string[], cfg: HighlightSettings | null): Promise<(jobId: string) => number> {
    const rows = await db.select({jobId: usage.jobId, n: sql<number>`count(*)`}).from(usage)
        .where(and(eq(usage.kind, "edit"), eq(usage.counted, true), sql`${usage.jobId} in (select value from json_each(${JSON.stringify(jobIds)}))`)).groupBy(usage.jobId)
    const made = new Map(rows.map((row) => [row.jobId, Number(row.n)]))
    return (jobId) => Math.max(0, (cfg?.limit.edits ?? 0) - (made.get(jobId) ?? 0))
}

/** What the film's container cost since it was last counted. An operation still running is assumed to use every processor. */
export function containerCost(job: Pick<HighlightJob, "meteredAt" | "step" | "stepStartedAt">, {container: {price, cores}}: HighlightSettings) {
    const seconds = (from: Date | null) => (from ? Math.max(0, Date.now() - from.getTime()) / 1000 : 0)
    return toMicros(seconds(job.meteredAt) * price.second + (job.step ? seconds(job.stepStartedAt) * cores * price.cpu : 0))
}

/**
 * The statement that books what a run cost. `close` also ends the run, so nothing stays reserved; `refunded` gives the
 * allowance back because there is no film. Money spent stays spent. Goes in the batch, and before the statement, that
 * changes the film: it does nothing when `still` no longer holds for a film in the making.
 */
export function settleRun(job: Pick<HighlightJob, "id" | "run">, cost: number | SQL, still?: SQL, close?: "delivered" | "refunded") {
    const active = and(eq(jobs.id, job.id), eq(jobs.run, job.run), inArray(jobs.state, [...ACTIVE_HIGHLIGHTS]), still)
    return db.update(usage).set({cost, ...(close && {reserved: 0}), ...(close === "refunded" && {counted: false})})
        .where(and(eq(usage.id, highlightRunId(job)), exists(db.select({id: jobs.id}).from(jobs).where(active))))
}
