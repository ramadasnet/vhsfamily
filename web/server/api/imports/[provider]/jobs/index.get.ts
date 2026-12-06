import type { ImportJobDTO } from '~~/shared/types'

/** Unfinished and recent imports of the family, with per-item progress. */
export default defineEventHandler(async (event): Promise<ImportJobDTO[]> => {
  const { family } = await requireUser(event)
  const providerId = getRouterParam(event, 'provider')!
  getImportProvider(providerId)
  return listImportJobs(family.id, providerId)
})
