import type { GooglePhotosSessionDTO } from '~~/shared/types'

/** Opens a picking session with the provider and returns the picker URL. */
export default defineEventHandler(async (event): Promise<GooglePhotosSessionDTO> => {
  const { user } = await requireUser(event)
  const provider = getImportProvider(getRouterParam(event, 'provider')!)
  const session = await provider.createSession(user.id)
  setResponseStatus(event, 201)
  return {
    id: session.id,
    pickerUri: session.pickerUri,
    mediaItemsSet: session.itemsReady,
    pollIntervalMs: session.pollIntervalMs,
    expireTime: session.expiresAt?.toISOString() ?? '',
  }
})
