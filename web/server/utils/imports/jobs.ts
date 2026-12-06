import { and, count, desc, eq, gt, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm'
import type { ImportItem, ImportJob } from '../../db/schema'
import type { ImportItemStatus, ImportJobDTO } from '~~/shared/types'
import type { ImportableItem } from './types'

/**
 * Background imports. A job and one row per picked item live in D1; items are
 * processed one at a time, independently of the browser:
 * - Workers: each item is a Cloudflare Queue message (up to 15 minutes each).
 * - Bun, or a Worker without the queue binding: processed in-process, and the
 *   `imports:resume` task picks up anything left behind.
 * Claiming an item takes a lease, so a duplicate message or a resume never
 * imports it twice, and an item abandoned mid-way is retried once its lease ends.
 */

const LEASE_MS = 20 * 60_000
const MAX_ATTEMPTS = 3
/** Google Photos media URLs expire after 60 minutes; refresh them before that. */
const URL_TTL_MS = 45 * 60_000
/** Queued items older than this are re-dispatched (their queue message may be lost). */
const STALE_QUEUED_MS = 3 * 60_000

export interface ImportQueueMessage {
  itemId: string
}

export async function createImportJob(opts: {
  familyId: string
  userId: string
  providerId: string
  sessionId: string
  albumId: string
  items: ImportableItem[]
  waitUntil?: (p: Promise<unknown>) => void
}): Promise<ImportJob> {
  const jobId = newId()
  const listedAt = now()
  const [job] = await db
    .insert(tables.importJobs)
    .values({
      id: jobId,
      familyId: opts.familyId,
      userId: opts.userId,
      provider: opts.providerId,
      sessionId: opts.sessionId,
      albumId: opts.albumId,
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

/** Processes items one after the other (in-process fallback, serialized per process). */
export function processImportItems(itemIds: string[], deadline = Number.POSITIVE_INFINITY) {
  localRun = localRun.then(async () => {
    for (const id of itemIds) {
      if (Date.now() > deadline) return
      await processImportItem(id).catch(err => console.error(`[imports] item ${id} crashed`, err))
    }
  })
  return localRun
}

/**
 * Re-dispatches items whose queue message was lost or whose worker died.
 * Without a queue, processes them directly until `deadline`.
 */
export async function resumeImports(deadline: number) {
  const t = now()
  const stale = await db
    .select({ id: tables.importItems.id })
    .from(tables.importItems)
    .where(
      or(
        and(eq(tables.importItems.status, 'queued'), lt(tables.importItems.updatedAt, new Date(t.getTime() - STALE_QUEUED_MS))),
        and(eq(tables.importItems.status, 'running'), lt(tables.importItems.leaseUntil, t)),
      ),
    )
    .orderBy(tables.importItems.createdAt)
    .limit(100)
  if (!stale.length) return 0
  const ids = stale.map(s => s.id)
  if (optionalWorkerBinding('IMPORTS')) {
    await db.update(tables.importItems).set({ updatedAt: t }).where(inArray(tables.importItems.id, ids))
    await dispatchImportItems(ids)
  } else {
    await processImportItems(ids, deadline)
  }
  return ids.length
}

/**
 * Claims and imports one item. Returns `retry` when it failed but may succeed
 * later (the item is back in `queued`), otherwise `done`.
 */
export async function processImportItem(itemId: string): Promise<'done' | 'retry'> {
  const t = now()
  const [row] = await db
    .update(tables.importItems)
    .set({
      status: 'running',
      attempts: sql`${tables.importItems.attempts} + 1`,
      leaseUntil: new Date(t.getTime() + LEASE_MS),
      updatedAt: t,
    })
    .where(
      and(
        eq(tables.importItems.id, itemId),
        or(
          eq(tables.importItems.status, 'queued'),
          and(eq(tables.importItems.status, 'running'), lt(tables.importItems.leaseUntil, t)),
        ),
      ),
    )
    .returning()
  if (!row) return 'done' // Already handled (duplicate message) or gone.

  const [job] = await db.select().from(tables.importJobs).where(eq(tables.importJobs.id, row.jobId)).limit(1)
  if (!job) return 'done'

  try {
    const { videoId, skipped } = await importItem(job, row)
    await db
      .update(tables.importItems)
      .set({ status: skipped ? 'skipped' : 'done', videoId, error: null, leaseUntil: null, updatedAt: now() })
      .where(eq(tables.importItems.id, row.id))
  } catch (err) {
    const e = err as { statusCode?: number, statusMessage?: string, message?: string }
    const retryable = !e.statusCode || e.statusCode >= 500 || e.statusCode === 429
    const retry = retryable && row.attempts < MAX_ATTEMPTS
    console.error(`[imports] item ${row.id} attempt ${row.attempts} failed: ${e.statusCode ?? ''} ${e.statusMessage || e.message}`)
    await db
      .update(tables.importItems)
      .set({
        status: retry ? 'queued' : 'failed',
        error: (e.statusMessage || e.message || 'Import failed').slice(0, 500),
        leaseUntil: null,
        updatedAt: now(),
      })
      .where(eq(tables.importItems.id, row.id))
    if (retry) return 'retry'
  }

  await finishJobIfDone(job)
  return 'done'
}

async function importItem(job: ImportJob, row: ImportItem): Promise<{ videoId: string | null, skipped: boolean }> {
  const provider = getImportProvider(job.provider)
  const videos = tables.videos

  // A previous attempt that died mid-upload leaves an `uploading` row behind: drop it.
  if (row.videoId) {
    await db.delete(videos).where(and(eq(videos.id, row.videoId), ne(videos.status, 'ready')))
  }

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

  const limits = getPlanLimits(family.plan)
  if (row.mediaType === 'video') {
    const usage = await familyUsage(family.id, family.plan)
    if (!canAddVideo(family.plan, usage.videos)) {
      throw createError({
        statusCode: 402,
        statusMessage: `Free families can store up to ${getPlanLimits('free').maxVideos} videos. Upgrade to Premium for unlimited videos.`,
      })
    }
  }

  let item = reviveItem(row.item)
  if (Date.now() - row.listedAt.getTime() > URL_TTL_MS) item = await refreshItem(job, row)

  const media = await provider.fetchMedia(job.userId, item)
  if (media.sizeBytes && media.sizeBytes > limits.maxVideoBytes) {
    await media.stream.cancel().catch(() => {})
    throw createError({ statusCode: 413, statusMessage: `Files must be smaller than ${formatBytes(limits.maxVideoBytes)} on the ${limits.plan} plan` })
  }

  const photo = row.mediaType === 'photo'
  const videoId = newId()
  const mimeType = media.mimeType || item.mimeType || (photo ? 'image/jpeg' : 'video/mp4')
  const ext = extensionForMime(mimeType, item.filename)
  const objectKey = photo ? mediaKeys.photoSource(family.id, videoId, ext) : mediaKeys.videoSource(family.id, videoId, ext)

  await db.insert(videos).values({
    id: videoId,
    familyId: family.id,
    albumId: job.albumId,
    mediaType: row.mediaType,
    title: titleFromFilename(item.filename),
    objectKey,
    mimeType,
    sizeBytes: media.sizeBytes ?? 0,
    width: item.width,
    height: item.height,
    durationSec: item.durationMs ? Math.round(item.durationMs / 1000) : null,
    status: 'uploading',
    source: job.provider,
    sourceItemId: item.id,
    recordedAt: item.createdAt,
    uploadedById: job.userId,
  })
  await db.update(tables.importItems).set({ videoId }).where(eq(tables.importItems.id, row.id))

  try {
    const size = await putStreamMultipart(objectKey, media.stream, mimeType)

    let thumbnailKey: string | null = null
    const poster = await provider.fetchThumbnail(job.userId, item).catch(() => null)
    if (poster) {
      thumbnailKey = photo ? mediaKeys.photoThumbnail(family.id, videoId) : mediaKeys.videoPoster(family.id, videoId)
      await blob.put(thumbnailKey, poster, { contentType: poster.type || 'image/jpeg' })
    }

    await db
      .update(videos)
      .set({ status: 'ready', sizeBytes: size, thumbnailKey, updatedAt: now() })
      .where(eq(videos.id, videoId))
  } catch (err) {
    await db.delete(videos).where(eq(videos.id, videoId))
    throw err
  }
  return { videoId, skipped: false }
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
  await touchAlbum(job.albumId)
  const [family] = await db.select().from(tables.families).where(eq(tables.families.id, job.familyId)).limit(1)
  // `auto` limits the cover to the included allowance so credits are never spent silently.
  if (family) {
    await generateAlbumCover(job.albumId, family, job.userId, { auto: true }).catch(err =>
      console.warn(`[imports] cover for album ${job.albumId} skipped: ${(err as Error).message}`),
    )
  }
}

/** Unfinished imports and those finished in the last day (or the given ids), newest first. */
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

  const items = await db
    .select({
      id: tables.importItems.id,
      jobId: tables.importItems.jobId,
      filename: tables.importItems.filename,
      mediaType: tables.importItems.mediaType,
      status: tables.importItems.status,
      error: tables.importItems.error,
    })
    .from(tables.importItems)
    .where(inArray(tables.importItems.jobId, jobs.map(j => j.job.id)))
    .orderBy(tables.importItems.createdAt)

  return jobs.map(({ job, albumName }) => {
    const own = items.filter(i => i.jobId === job.id)
    const counts: Record<ImportItemStatus, number> = { queued: 0, running: 0, done: 0, skipped: 0, failed: 0 }
    for (const i of own) counts[i.status]++
    return {
      id: job.id,
      provider: job.provider,
      albumId: job.albumId,
      albumName,
      createdAt: job.createdAt.getTime(),
      finishedAt: job.finishedAt?.getTime() ?? null,
      counts,
      items: own.map(({ jobId: _, ...i }) => i),
    }
  })
}
