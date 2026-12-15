import { and, count, desc, eq, gte, gt, inArray, isNull, lt, ne, notExists, or, sql } from 'drizzle-orm'
import type { ImportItem, ImportJob } from '../../db/schema'
import type { CityLocation, ImportItemStatus, ImportJobDTO } from '~~/shared/types'
import { backfillMediaCities, cityLookupEnabled, mediaLocationValues } from '../geocoding'
import type { ImportableItem } from './types'

/**
 * Background imports. A job and one row per picked item live in D1; items are
 * processed one at a time, independently of the browser:
 * - Workers: each item is a Cloudflare Queue message. A consumer gets 15 minutes,
 *   so an item that can't finish within `QUEUE_ITEM_BUDGET_MS` is stopped and retried.
 * - Bun, or a Worker without the queue binding: processed in-process, and the
 *   `imports:resume` task picks up anything left behind (bounded by its own deadline).
 * Claiming an item takes a lease, so a duplicate message or a resume never
 * imports it twice, and an item abandoned mid-way is retried once its lease ends
 * (at most `MAX_ATTEMPTS` times in total, then it fails so its job can finish).
 * A unique index on (family, source, source item) keeps concurrent jobs from storing an item twice.
 */

const LEASE_MS = 20 * 60_000
const MAX_ATTEMPTS = 3
/** Google Photos media URLs expire after 60 minutes; refresh them before that. */
const URL_TTL_MS = 45 * 60_000
/** Queued items older than this are re-dispatched (their queue message may be lost). */
const STALE_QUEUED_MS = 3 * 60_000
/** Time one queue batch (one item) may spend importing, inside the consumer's 15-minute limit. */
export const QUEUE_ITEM_BUDGET_MS = 13 * 60_000

export interface ImportQueueMessage {
  itemId: string
}

export async function createImportJob(opts: {
  familyId: string
  userId: string
  providerId: string
  sessionId: string
  albumId: string
  fallbackCity?: CityLocation | null
  items: ImportableItem[]
  /** When the items (and their expiring media URLs) were listed; defaults to now. */
  listedAt?: Date
  waitUntil?: (p: Promise<unknown>) => void
}): Promise<ImportJob> {
  const jobId = newId()
  const listedAt = opts.listedAt ?? now()
  const [job] = await db
    .insert(tables.importJobs)
    .values({
      id: jobId,
      familyId: opts.familyId,
      userId: opts.userId,
      provider: opts.providerId,
      sessionId: opts.sessionId,
      albumId: opts.albumId,
      fallbackCity: opts.fallbackCity,
    })
    .returning()
  const rows = opts.items.map(item => ({
    id: newId(),
    jobId,
    sourceItemId: item.id,
    mediaType: item.mediaType,
    filename: item.filename,
    item: JSON.stringify(item),
    listedAt,
  }))
  // Stay well under D1's 100 bound parameters per statement.
  for (let i = 0; i < rows.length; i += 10) await db.insert(tables.importItems).values(rows.slice(i, i + 10))
  await dispatchImportItems(rows.map(r => r.id), opts.waitUntil)
  return job!
}

/** Hands items to the queue, or starts processing them in this process. */
export async function dispatchImportItems(itemIds: string[], waitUntil?: (p: Promise<unknown>) => void) {
  if (!itemIds.length) return
  const queue = optionalWorkerBinding('IMPORTS')
  if (queue) {
    for (let i = 0; i < itemIds.length; i += 100) {
      await queue.sendBatch(itemIds.slice(i, i + 100).map(itemId => ({ body: { itemId } })))
    }
    return
  }
  const work = processImportItems(itemIds)
  // On a Worker without a queue this only gets ~30s; `imports:resume` continues from there.
  if (waitUntil) waitUntil(work)
  else void work
}

let localRun: Promise<void> = Promise.resolve()

/**
 * Processes items one after the other (in-process fallback, serialized per process).
 * No item starts after `deadline`; with `stopAtDeadline` (a Worker's hard time limit),
 * an item still running then is stopped and retried later.
 */
export function processImportItems(itemIds: string[], deadline = Number.POSITIVE_INFINITY, stopAtDeadline = false) {
  localRun = localRun.then(async () => {
    for (const id of itemIds) {
      if (Date.now() > deadline) return
      await processImportItem(id, { deadline: stopAtDeadline ? deadline : undefined }).catch(err => console.error(`[imports] item ${id} crashed`, err))
    }
  })
  return localRun
}

/**
 * Re-dispatches items whose queue message was lost or whose worker died, fails
 * items abandoned too often, and finishes jobs whose finalization was interrupted.
 * Without a queue, processes the items directly until `deadline` (see `processImportItems`).
 */
export async function resumeImports(deadline: number, stopAtDeadline = false) {
  const t = now()
  const items = tables.importItems
  await db
    .update(items)
    .set({ status: 'failed', error: ABANDONED_ERROR, leaseUntil: null, updatedAt: t })
    .where(and(eq(items.status, 'running'), lt(items.leaseUntil, t), gte(items.attempts, MAX_ATTEMPTS)))
  await finishStalledJobs(t)

  const stale = await db
    .select({ id: items.id })
    .from(items)
    .where(
      or(
        and(eq(items.status, 'queued'), lt(items.updatedAt, new Date(t.getTime() - STALE_QUEUED_MS))),
        and(eq(items.status, 'running'), lt(items.leaseUntil, t)),
      ),
    )
    .orderBy(items.createdAt)
    .limit(100)
  if (!stale.length) return 0
  const ids = stale.map(s => s.id)
  if (optionalWorkerBinding('IMPORTS')) {
    await db.update(items).set({ updatedAt: t }).where(inArray(items.id, ids))
    await dispatchImportItems(ids)
  } else {
    await processImportItems(ids, deadline, stopAtDeadline)
  }
  return ids.length
}

const ABANDONED_ERROR = 'The import stopped responding, please retry'

/** Unfinished jobs with nothing left to do (e.g. finalization crashed after the last item). */
async function finishStalledJobs(t: Date) {
  const jobs = tables.importJobs
  const items = tables.importItems
  const stalled = await db
    .select()
    .from(jobs)
    .where(
      and(
        isNull(jobs.finishedAt),
        // Skip jobs still being created (their items are inserted after the job row).
        lt(jobs.updatedAt, new Date(t.getTime() - STALE_QUEUED_MS)),
        notExists(
          db
            .select({ id: items.id })
            .from(items)
            .where(and(eq(items.jobId, jobs.id), inArray(items.status, ['queued', 'running']))),
        ),
      ),
    )
    .limit(20)
  for (const job of stalled) {
    await finishJobIfDone(job).catch(err => console.error(`[imports] finishing job ${job.id} failed`, err))
  }
}

/**
 * Claims and imports one item. Returns `retry` when it failed but may succeed
 * later (the item is back in `queued`), otherwise `done`. When anything else
 * fails after the claim, the item is handed back (`queued`) before the error is rethrown.
 */
export async function processImportItem(itemId: string, opts: { deadline?: number } = {}): Promise<'done' | 'retry'> {
  const items = tables.importItems
  const t = now()
  const lease = new Date(t.getTime() + LEASE_MS)
  const [row] = await db
    .update(items)
    .set({
      status: 'running',
      attempts: sql`${items.attempts} + 1`,
      leaseUntil: lease,
      updatedAt: t,
    })
    .where(
      and(
        eq(items.id, itemId),
        or(
          eq(items.status, 'queued'),
          and(eq(items.status, 'running'), lt(items.leaseUntil, t), lt(items.attempts, MAX_ATTEMPTS)),
        ),
      ),
    )
    .returning()
  if (!row) {
    // Already handled (duplicate message), owned by another worker, abandoned too often, or gone.
    await settleUnclaimed(itemId, t)
    return 'done'
  }

  try {
    const [job] = await db.select().from(tables.importJobs).where(eq(tables.importJobs.id, row.jobId)).limit(1)
    if (!job) return 'done'

    try {
      const { videoId, skipped } = await importItem(job, row, opts.deadline)
      await db
        .update(items)
        .set({ status: skipped ? 'skipped' : 'done', videoId, error: null, leaseUntil: null, updatedAt: now() })
        .where(eq(items.id, row.id))
    } catch (err) {
      const e = err as { statusCode?: number, statusMessage?: string, message?: string }
      const retryable = !e.statusCode || e.statusCode >= 500 || e.statusCode === 429
      const retry = retryable && row.attempts < MAX_ATTEMPTS
      console.error(`[imports] item ${row.id} attempt ${row.attempts} failed: ${e.statusCode ?? ''} ${e.statusMessage || e.message}`)
      await db
        .update(items)
        .set({
          status: retry ? 'queued' : 'failed',
          error: (e.statusMessage || e.message || 'Import failed').slice(0, 500),
          leaseUntil: null,
          updatedAt: now(),
        })
        .where(eq(items.id, row.id))
      if (retry) return 'retry'
    }

    await finishJobIfDone(job)
    return 'done'
  } catch (err) {
    // Hand the item back if it is still ours, so the redelivered message can claim it again.
    await db
      .update(items)
      .set({ status: 'queued', leaseUntil: null, updatedAt: now() })
      .where(and(eq(items.id, row.id), eq(items.status, 'running'), eq(items.leaseUntil, lease)))
      .catch(() => {})
    throw err
  }
}

/** For an item that could not be claimed: fail it when abandoned too often, and finish its job if that is all that was left. */
async function settleUnclaimed(itemId: string, t: Date) {
  const items = tables.importItems
  await db
    .update(items)
    .set({ status: 'failed', error: ABANDONED_ERROR, leaseUntil: null, updatedAt: t })
    .where(and(eq(items.id, itemId), eq(items.status, 'running'), lt(items.leaseUntil, t), gte(items.attempts, MAX_ATTEMPTS)))
  const [item] = await db.select({ jobId: items.jobId, status: items.status }).from(items).where(eq(items.id, itemId)).limit(1)
  if (!item || item.status === 'queued' || item.status === 'running') return
  const [job] = await db
    .select()
    .from(tables.importJobs)
    .where(and(eq(tables.importJobs.id, item.jobId), isNull(tables.importJobs.finishedAt)))
    .limit(1)
  // Finishing may have failed after the item completed: try again.
  if (job) await finishJobIfDone(job)
}

async function importItem(job: ImportJob, row: ImportItem, deadline?: number): Promise<{ videoId: string | null, skipped: boolean }> {
  const provider = getImportProvider(job.provider)
  const videos = tables.videos
  const photo = row.mediaType === 'photo'

  // A previous attempt that died mid-upload leaves an `uploading` row behind: drop it.
  if (row.videoId) await dropUnfinishedVideo(eq(videos.id, row.videoId))

  const [dup] = await db
    .select({ id: videos.id })
    .from(videos)
    .where(
      and(
        eq(videos.familyId, job.familyId),
        eq(videos.source, job.provider),
        eq(videos.sourceItemId, row.sourceItemId),
        eq(videos.status, 'ready'),
      ),
    )
    .limit(1)
  if (dup) return { videoId: dup.id, skipped: true }

  const [family] = await db.select().from(tables.families).where(eq(tables.families.id, job.familyId)).limit(1)
  const [album] = await db.select({ id: tables.albums.id }).from(tables.albums).where(eq(tables.albums.id, job.albumId)).limit(1)
  if (!family || !album) throw createError({ statusCode: 404, statusMessage: 'The album was deleted' })
  if (family.deletingAt) throw createError({ statusCode: 409, statusMessage: 'This family is being deleted' })
  const limits = getPlanLimits(family.plan)

  let item = reviveItem(row.item)
  const videoId = newId()
  // Stored, then served as the object's Content-Type: only ever a checked type.
  const typeFor = (mime: string | null | undefined) => {
    const type = normalizeMime(mime || '')
    return (photo ? isAllowedPhotoType(type) : isAllowedVideoType(type)) ? type : null
  }
  let mimeType = typeFor(item.mimeType) ?? (photo ? 'image/jpeg' : 'video/mp4')
  const ext = extensionForMime(mimeType, item.filename)
  const objectKey = photo ? mediaKeys.photoSource(family.id, videoId, ext) : mediaKeys.videoSource(family.id, videoId, ext)
  let thumbnailKey: string | null = null

  // The row reserves the item (unique per family and source item) and, for videos, a slot of the plan.
  const reserve = () =>
    db
      .insert(videos)
      .values({
        id: videoId,
        familyId: family.id,
        albumId: job.albumId,
        mediaType: row.mediaType,
        title: titleFromFilename(item.filename),
        objectKey,
        mimeType,
        sizeBytes: 0,
        width: item.width,
        height: item.height,
        durationSec: item.durationMs ? Math.round(item.durationMs / 1000) : null,
        status: 'uploading',
        source: job.provider,
        sourceItemId: row.sourceItemId,
        recordedAt: item.createdAt,
        uploadedById: job.userId,
      })
      .onConflictDoNothing()
      .returning({ id: videos.id })
  let inserted = await reserve()
  if (!inserted.length) {
    const other = await claimedElsewhere(job, row)
    if (other) return other
    inserted = await reserve() // An abandoned copy was cleared.
    if (!inserted.length) throw createError({ statusCode: 503, statusMessage: 'This item is being imported by another import' })
  }
  await db.update(tables.importItems).set({ videoId }).where(eq(tables.importItems.id, row.id))

  try {
    if (!photo && limits.maxVideos !== null) {
      // Count this family's videos up to this row: of concurrent imports, the earlier rows win the last slots.
      const [taken] = await db
        .select({ n: count() })
        .from(videos)
        .where(
          and(
            eq(videos.familyId, family.id),
            eq(videos.mediaType, 'video'),
            ne(videos.status, 'failed'),
            sql`rowid <= (select v.rowid from ${videos} v where v.id = ${videoId})`,
          ),
        )
      if ((taken?.n ?? 0) > limits.maxVideos) {
        throw createError({
          statusCode: 402,
          statusMessage: `Free families can store up to ${getPlanLimits('free').maxVideos} videos. Upgrade to Premium for unlimited videos.`,
        })
      }
    }

    if (Date.now() - row.listedAt.getTime() > URL_TTL_MS) item = await refreshItem(job, row)

    const tooLarge = () =>
      createError({ statusCode: 413, statusMessage: `Files must be smaller than ${formatBytes(limits.maxVideoBytes)} on the ${limits.plan} plan` })
    const media = await provider.fetchMedia(job.userId, item)
    if (media.sizeBytes && media.sizeBytes > limits.maxVideoBytes) {
      await media.stream.cancel().catch(() => {})
      throw tooLarge()
    }
    const served = typeFor(media.mimeType)
    if (served && served !== mimeType) mimeType = served
    // Content-Length is optional: enforce the size (and the time budget) while streaming.
    const stream = limitStream(media.stream, {
      maxBytes: limits.maxVideoBytes,
      deadline,
      tooLarge,
      timedOut: () => createError({ statusCode: 503, statusMessage: 'The import took too long and will be retried' }),
    })
    const size = await putStreamMultipart(objectKey, stream, mimeType)
    const location = await readStoredMediaMetadata(objectKey, size, mimeType)

    const poster = await provider.fetchThumbnail(job.userId, item).catch(() => null)
    if (poster) {
      thumbnailKey = photo ? mediaKeys.photoThumbnail(family.id, videoId) : mediaKeys.videoPoster(family.id, videoId)
      await blob.put(thumbnailKey, poster, { contentType: isAllowedPhotoType(poster.type) ? normalizeMime(poster.type) : 'image/jpeg' })
    }

    // The job may have been deleted (e.g. its user left the family) while this item ran.
    const [current] = await db.select({ id: tables.importJobs.id }).from(tables.importJobs).where(eq(tables.importJobs.id, job.id)).limit(1)
    if (!current) throw createError({ statusCode: 410, statusMessage: 'The import was cancelled' })
    // A family deletion that started before the objects were stored won't see them: the catch below removes them.
    await ensureFamilyWritable(family.id)

    await db
      .update(videos)
      .set({
        status: 'ready',
        sizeBytes: size,
        mimeType,
        thumbnailKey,
        ...mediaLocationValues(location, job.fallbackCity),
        recordedAt: item.createdAt ?? location.recordedAt,
        updatedAt: now(),
      })
      .where(eq(videos.id, videoId))
  } catch (err) {
    await db.delete(videos).where(eq(videos.id, videoId))
    await deleteBlobs([objectKey, thumbnailKey])
    throw err
  }
  if (cityLookupEnabled()) {
    await (async () => {
      const [user] = await db.select({ locale: tables.users.locale }).from(tables.users).where(eq(tables.users.id, job.userId)).limit(1)
      await backfillMediaCities(job.familyId, user?.locale ?? null, { id: videoId })
    })().catch(() => {})
  }
  return { videoId, skipped: false }
}

/**
 * Another row already holds this item: skip it if that copy is ready; clear it
 * (returning null, to insert again) if it is unfinished and was abandoned long
 * ago, e.g. by a deleted job; otherwise another import is copying it right now,
 * so this attempt is retried later.
 */
async function claimedElsewhere(job: ImportJob, row: ImportItem): Promise<{ videoId: string, skipped: true } | null> {
  const videos = tables.videos
  const sameItem = and(eq(videos.familyId, job.familyId), eq(videos.source, job.provider), eq(videos.sourceItemId, row.sourceItemId))
  const [other] = await db.select({ id: videos.id, status: videos.status, updatedAt: videos.updatedAt }).from(videos).where(sameItem).limit(1)
  if (!other) return null
  if (other.status === 'ready') return { videoId: other.id, skipped: true }
  if (other.updatedAt.getTime() < Date.now() - LEASE_MS) {
    await dropUnfinishedVideo(eq(videos.id, other.id))
    return null
  }
  throw createError({ statusCode: 503, statusMessage: 'This item is being imported by another import' })
}

/** Deletes unfinished video rows matching `where`, and their stored objects. */
async function dropUnfinishedVideo(where: ReturnType<typeof eq>) {
  const videos = tables.videos
  const rows = await db
    .delete(videos)
    .where(and(where, ne(videos.status, 'ready')))
    .returning({ objectKey: videos.objectKey, thumbnailKey: videos.thumbnailKey })
  await deleteBlobs(rows.flatMap(r => [r.objectKey, r.thumbnailKey]))
}

function reviveItem(json: string): ImportableItem {
  const item = JSON.parse(json) as ImportableItem
  if (item.createdAt) item.createdAt = new Date(item.createdAt)
  return item
}

/** Lists the picking session again for fresh media URLs and stores them for the job's pending items. */
async function refreshItem(job: ImportJob, row: ImportItem): Promise<ImportableItem> {
  const fresh = await getImportProvider(job.provider).listSelectedItems(job.userId, job.sessionId)
  const byId = new Map(fresh.map(i => [i.id, i]))
  const pending = await db
    .select({ id: tables.importItems.id, sourceItemId: tables.importItems.sourceItemId })
    .from(tables.importItems)
    .where(and(eq(tables.importItems.jobId, job.id), inArray(tables.importItems.status, ['queued', 'running'])))
  const listedAt = now()
  for (const p of pending) {
    const item = byId.get(p.sourceItemId)
    if (item) await db.update(tables.importItems).set({ item: JSON.stringify(item), listedAt }).where(eq(tables.importItems.id, p.id))
  }
  const item = byId.get(row.sourceItemId)
  if (!item) throw createError({ statusCode: 404, statusMessage: 'This item is no longer in the selection, please pick it again' })
  return item
}

/** Once no item is pending: release the provider session, refresh the album and its AI cover. */
async function finishJobIfDone(job: ImportJob) {
  const items = tables.importItems
  const [pending] = await db
    .select({ n: count() })
    .from(items)
    .where(and(eq(items.jobId, job.id), inArray(items.status, ['queued', 'running'])))
  if ((pending?.n ?? 0) > 0) return

  const [claimed] = await db
    .update(tables.importJobs)
    .set({ finishedAt: now(), updatedAt: now() })
    .where(and(eq(tables.importJobs.id, job.id), sql`${tables.importJobs.finishedAt} is null`))
    .returning()
  if (!claimed) return

  const [[failed], [imported]] = await Promise.all([
    db.select({ n: count() }).from(items).where(and(eq(items.jobId, job.id), eq(items.status, 'failed'))),
    db.select({ n: count() }).from(items).where(and(eq(items.jobId, job.id), eq(items.status, 'done'))),
  ])
  // Keep the session while items can still be retried: it is needed to refresh their media URLs.
  if (!failed?.n) await getImportProvider(job.provider).deleteSession(job.userId, job.sessionId).catch(() => {})
  if (!imported?.n) return
  await touchAlbum(job.albumId).catch(err => console.warn(`[imports] touching album ${job.albumId} failed: ${(err as Error).message}`))
  const [family] = await db.select().from(tables.families).where(eq(tables.families.id, job.familyId)).limit(1)
  // `auto` limits the cover to the included allowance so credits are never spent silently.
  if (family) {
    await generateAlbumCover(job.albumId, family, job.userId, { auto: true }).catch(err =>
      console.warn(`[imports] cover for album ${job.albumId} skipped: ${(err as Error).message}`),
    )
  }
}

/**
 * Unfinished imports and those finished in the last day (or the given ids), newest first.
 * Polled while imports run, so items are only listed while running or failed; the rest are counts.
 */
export async function listImportJobs(familyId: string, providerId: string, ids?: string[]): Promise<ImportJobDTO[]> {
  const jobs = await db
    .select({ job: tables.importJobs, albumName: tables.albums.name })
    .from(tables.importJobs)
    .innerJoin(tables.albums, eq(tables.albums.id, tables.importJobs.albumId))
    .where(
      and(
        eq(tables.importJobs.familyId, familyId),
        eq(tables.importJobs.provider, providerId),
        ids
          ? inArray(tables.importJobs.id, ids)
          : or(isNull(tables.importJobs.finishedAt), gt(tables.importJobs.finishedAt, new Date(Date.now() - 86_400_000))),
      ),
    )
    .orderBy(desc(tables.importJobs.createdAt))
    .limit(10)
  if (!jobs.length) return []

  const items = tables.importItems
  const jobIds = jobs.map(j => j.job.id)
  const [totals, listed] = await Promise.all([
    db
      .select({ jobId: items.jobId, status: items.status, n: count() })
      .from(items)
      .where(inArray(items.jobId, jobIds))
      .groupBy(items.jobId, items.status),
    db
      .select({ id: items.id, jobId: items.jobId, filename: items.filename, mediaType: items.mediaType, status: items.status, error: items.error })
      .from(items)
      .where(and(inArray(items.jobId, jobIds), inArray(items.status, ['running', 'failed'])))
      .orderBy(items.createdAt),
  ])

  return jobs.map(({ job, albumName }) => {
    const counts: Record<ImportItemStatus, number> = { queued: 0, running: 0, done: 0, skipped: 0, failed: 0 }
    for (const row of totals) if (row.jobId === job.id) counts[row.status] += Number(row.n)
    return {
      id: job.id,
      provider: job.provider,
      albumId: job.albumId,
      albumName,
      createdAt: job.createdAt.getTime(),
      finishedAt: job.finishedAt?.getTime() ?? null,
      total: Object.values(counts).reduce((a, n) => a + n, 0),
      counts,
      items: listed.filter(i => i.jobId === job.id).map(({ jobId: _, ...i }) => i),
    }
  })
}
