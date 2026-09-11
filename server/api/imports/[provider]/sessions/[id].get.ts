import type { GooglePhotosSessionDTO } from '~~/shared/types'

/** Polls a picking session until the user finished selecting. */
export default defineEventHandler(async (event): Promise<GooglePhotosSessionDTO> => {
  const { user } = await requireUser(event)
  const provider = getImportProvider(getRouterParam(event, 'provider')!)
  const session = await provider.getSession(user.id, getRouterParam(event, 'id')!)
  return {
    id: session.id,
    pickerUri: session.pickerUri,
    mediaItemsSet: session.itemsReady,
    pollIntervalMs: session.pollIntervalMs,
    expireTime: session.expiresAt?.toISOString() ?? '',
  }
})
