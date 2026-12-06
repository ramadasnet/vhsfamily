import { googlePhotosProvider } from './google-photos'
import type { MediaImportProvider } from './types'

export type * from './types'

/**
 * Registry of media import providers. To add e.g. Apple Photos, implement
 * `MediaImportProvider` and register it here; the API routes and UI are generic.
 */
const providers: Record<string, MediaImportProvider> = {
  [googlePhotosProvider.id]: googlePhotosProvider,
}

export function getImportProvider(id: string): MediaImportProvider {
  const provider = providers[id]
  if (!provider) throw createError({ statusCode: 404, statusMessage: `Unknown import provider "${id}"` })
  return provider
}

export function listImportProviders(): Array<Pick<MediaImportProvider, 'id' | 'label'>> {
  return Object.values(providers).map(p => ({ id: p.id, label: p.label }))
}

export * from './jobs'
