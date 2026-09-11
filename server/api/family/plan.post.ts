import { z } from 'zod'

const schema = z.object({
  plan: z.enum(['free', 'premium']),
})

/**
 * Plan changes. Until a payment provider is wired up, upgrading returns 501
 * with a "coming soon" code; in development the plan can be toggled freely so
 * the Premium experience can be tested end-to-end.
 */
export default defineEventHandler(async (event) => {
  const { user, family } = await requireOwner(event)
  const body = await readValidatedBody(event, schema.parse)

  if (import.meta.dev && !billingProvider) {
    await setFamilyPlan(family.id, body.plan)
    return { plan: body.plan, dev: true }
  }

  if (!billingProvider) {
    throw createError({
      statusCode: 501,
      statusMessage: 'Premium subscriptions are coming soon',
      data: { code: 'billing_not_configured' },
    })
  }

  const returnUrl = `${useRuntimeConfig(event).public.siteUrl}/family`
  if (body.plan === 'premium') {
    return billingProvider.createCheckoutSession({ familyId: family.id, userId: user.id, returnUrl })
  }
  return billingProvider.createPortalSession({ familyId: family.id, returnUrl })
})
