import { and, eq } from 'drizzle-orm'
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

  const items = await db
    .update(tables.importItems)
    .set({ status: 'queued', attempts: 0, error: null, updatedAt: now() })
    .where(and(eq(tables.importItems.jobId, id), eq(tables.importItems.status, 'failed')))
    .returning({ id: tables.importItems.id })
  if (items.length) {
    await db.update(tables.importJobs).set({ finishedAt: null, updatedAt: now() }).where(eq(tables.importJobs.id, id))
    await dispatchImportItems(items.map(i => i.id), p => event.waitUntil(p))
  }
  const [dto] = await listImportJobs(family.id, providerId, [id])
  return dto!
})
