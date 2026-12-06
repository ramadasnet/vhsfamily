import { and, eq, exists } from 'drizzle-orm'
import type { ImportJobDTO } from '~~/shared/types'

/** Queues the failed items of an import again. */
export default defineEventHandler(async (event): Promise<ImportJobDTO> => {
  const { family } = await requireUser(event)
  const providerId = getRouterParam(event, 'provider')!
  const id = getRouterParam(event, 'id')!
  const [job] = await db
    .select()
    .from(tables.importJobs)
    .where(and(eq(tables.importJobs.id, id), eq(tables.importJobs.familyId, family.id), eq(tables.importJobs.provider, providerId)))
    .limit(1)
  if (!job) throw createError({ statusCode: 404, statusMessage: 'Import not found' })

  // One batch (a single D1 transaction): the job never reads as finished while its items are queued again.
  const failed = and(eq(tables.importItems.jobId, id), eq(tables.importItems.status, 'failed'))
  const t = now()
  const [, items] = await db.batch([
    db
      .update(tables.importJobs)
      .set({ finishedAt: null, updatedAt: t })
      .where(and(eq(tables.importJobs.id, id), exists(db.select({ id: tables.importItems.id }).from(tables.importItems).where(failed)))),
    db
      .update(tables.importItems)
      .set({ status: 'queued', attempts: 0, error: null, updatedAt: t })
      .where(failed)
      .returning({ id: tables.importItems.id }),
  ])
  if (items.length) await dispatchImportItems(items.map(i => i.id), p => event.waitUntil(p))
  const [dto] = await listImportJobs(family.id, providerId, [id])
  return dto!
})
