/**
 * Authenticated, range-capable media streaming (videos, posters, covers).
 * Keys are namespaced per family (`families/<familyId>/...`) so we can verify
 * ownership without a database round-trip.
 */
export default defineEventHandler(async (event) => {
  assertMethod(event, ['GET', 'HEAD'])
  const { family } = await requireUser(event)
  const key = decodeURIComponent(getRouterParam(event, 'key') || '')

  if (!key || key.includes('..') || !key.startsWith(mediaKeys.familyPrefix(family.id))) {
    throw createError({ statusCode: 404, statusMessage: 'Not found' })
  }

  return streamMedia(event, key)
})
