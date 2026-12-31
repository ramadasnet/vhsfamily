import { and, eq, or } from 'drizzle-orm'

/**
 * Authenticated, range-capable media streaming (videos, posters, covers).
 * Keys are namespaced per family (`families/<familyId>/...`) so we can verify
 * ownership without a database round-trip — except under `highlights/`, where
 * unsaved drafts are private to the requester and only saved videos may be
 * streamed by the whole family. A member's own music is only served by `/api/music`.
 */
export default defineEventHandler(async (event) => {
  assertMethod(event, ['GET', 'HEAD'])
  const { family } = await requireUser(event)
  const key = decodeURIComponent(getRouterParam(event, 'key') || '')

  if (!key || key.includes('..') || key.includes('//') || key.includes('\\') || !key.startsWith(mediaKeys.familyPrefix(family.id))) {
    throw createError({ statusCode: 404, statusMessage: 'Not found' })
  }

  if (key.startsWith(`${mediaKeys.familyPrefix(family.id)}music/`)) {
    throw createError({ statusCode: 404, statusMessage: 'Not found' })
  }

  if (key.startsWith(`${mediaKeys.familyPrefix(family.id)}highlights/`)) {
    const [saved] = await db
      .select({ id: tables.videos.id })
      .from(tables.videos)
      .where(and(eq(tables.videos.familyId, family.id), or(eq(tables.videos.objectKey, key), eq(tables.videos.thumbnailKey, key))))
      .limit(1)
    if (!saved) {
      throw createError({ statusCode: 404, statusMessage: 'Not found' })
    }
  }

  return streamMedia(event, key)
})
