import { z } from 'zod'

const schema = z.object({
  email: z.string().trim().email().optional().or(z.literal('')),
})

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** Creates a shareable invite link. Any family member can invite. */
export default defineEventHandler(async (event) => {
  const { user, family } = await requireUser(event)
  const body = await readValidatedBody(event, schema.parse)
  const siteUrl = useRuntimeConfig(event).public.siteUrl

  const invite = {
    id: newId(),
    familyId: family.id,
    token: newToken(),
    email: body.email ? body.email.toLowerCase() : null,
    invitedById: user.id,
    expiresAt: new Date(Date.now() + INVITE_TTL_MS),
  }
  await db.insert(tables.familyInvites).values(invite)

  setResponseStatus(event, 201)
  return toInviteDTO(
    { ...invite, acceptedAt: null, acceptedById: null, createdAt: now() },
    user.name,
    siteUrl,
  )
})
