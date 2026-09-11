import { z } from 'zod'

const schema = z.object({
  positionSec: z.number().min(0),
  durationSec: z.number().min(0),
})

/** Saves the playback position (powers "Continue watching"). */
export default defineEventHandler(async (event) => {
  const { user, family } = await requireUser(event)
  const id = getRouterParam(event, 'id')!
  const body = await readValidatedBody(event, schema.parse)
  await requireVideoRow(family.id, id)

  const position = Math.floor(body.positionSec)
  const duration = Math.floor(body.durationSec)
  const completed = duration > 0 && position >= duration - 10

  await db
    .insert(tables.watchProgress)
    .values({ userId: user.id, videoId: id, positionSec: position, durationSec: duration, completed, updatedAt: now() })
    .onConflictDoUpdate({
      target: [tables.watchProgress.userId, tables.watchProgress.videoId],
      set: { positionSec: position, durationSec: duration, completed, updatedAt: now() },
    })

  return { ok: true, completed }
})
