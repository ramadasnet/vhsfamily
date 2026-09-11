import { eq } from 'drizzle-orm'
import type { Plan } from '~~/shared/types'

/**
 * Billing integration point. The payment provider (Stripe, Paddle, Lemon
 * Squeezy, ...) and pricing are not decided yet, so this only defines the
 * contract the rest of the app depends on:
 *
 *  - `createCheckoutSession` returns a URL to redirect the user to.
 *  - the provider's webhook should call `setFamilyPlan` on subscription
 *    created / cancelled events.
 */
export interface BillingProvider {
  createCheckoutSession(input: { familyId: string, userId: string, returnUrl: string }): Promise<{ url: string }>
  createPortalSession(input: { familyId: string, returnUrl: string }): Promise<{ url: string }>
}

export const billingProvider: BillingProvider | null = null

export async function setFamilyPlan(familyId: string, plan: Plan, refs: { customerId?: string | null, subscriptionId?: string | null } = {}) {
  await db
    .update(tables.families)
    .set({
      plan,
      billingCustomerId: refs.customerId ?? undefined,
      billingSubscriptionId: refs.subscriptionId ?? undefined,
      updatedAt: now(),
    })
    .where(eq(tables.families.id, familyId))
}
