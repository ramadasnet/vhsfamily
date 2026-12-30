import { z } from 'zod'
import { isLocale, localeCookie, matchLocale, negotiateLocale } from '../../../../shared/i18n'
import type { CreatedInviteDTO } from '~~/shared/types'

const schema = z.object({
  email: z.string().trim().max(254).pipe(z.union([z.literal(''), z.string().email()])).optional(),
})

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Creates an invite link and, when an address is given, emails it. The link works either way;
 * `emailStatus` tells whether the email went out. Any family member can invite.
 */
export default defineEventHandler(async (event): Promise<CreatedInviteDTO> => {
  const { user, family } = await requireUser(event)
  if (family.deletingAt) throw createError({ statusCode: 409, statusMessage: 'This family is being deleted' })
  // The apps show this message as it is.
  const { data: body } = await readValidatedBody(event, input => schema.safeParse(input))
  if (!body) throw createError({ statusCode: 400, statusMessage: 'Enter a valid email address' })
  const siteUrl = useRuntimeConfig(event).public.siteUrl

  const invite = {
    id: newId(),
    familyId: family.id,
    token: newToken(),
    email: body.email ? body.email.toLowerCase() : null,
    invitedById: user.id,
    expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    acceptedAt: null,
    acceptedById: null,
    emailedAt: null,
    createdAt: now(),
  }
  await db.insert(tables.familyInvites).values(invite)

  const dto = toInviteDTO(invite, user.name, siteUrl)
  setResponseStatus(event, 201)
  if (!invite.email) return { ...dto, emailStatus: null }

  // The invitee's language is unknown; the inviter's is the best guess.
  const locale = isLocale(user.locale)
    ? user.locale
    : (matchLocale(getCookie(event, localeCookie)) ?? negotiateLocale(getRequestHeader(event, 'accept-language')))
  const emailStatus = await sendInviteEmail(
    { ...invite, email: invite.email },
    { inviterName: user.name, familyName: family.name, url: dto.url },
    locale ?? undefined,
  )
  return { ...dto, emailedAt: emailStatus === 'sent' ? Date.now() : null, emailStatus }
})
