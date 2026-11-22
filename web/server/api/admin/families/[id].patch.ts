import {eq} from "drizzle-orm"
import {z} from "zod"
import type {AdminFamily} from "~~/shared/types/admin"

const schema = z.object({
    name: z.string().trim().min(1).max(60).optional(),
    plan: z.enum(["free", "premium"]).optional(),
    billingCustomerId: z.string().trim().min(1).max(255).nullable().optional(),
    billingSubscriptionId: z.string().trim().min(1).max(255).nullable().optional()
}).strict()

export default defineEventHandler(async (event): Promise<AdminFamily> => {
    await requireAdmin(event)
    const family = await adminFamilyById(adminRouteId(event))
    const body = await readValidatedBody(event, schema.parse)
    if (body.name !== undefined) await db.update(tables.families).set({name: body.name, updatedAt: now()}).where(eq(tables.families.id, family.id))
    await updateFamilyBilling(family.id, {plan: body.plan, customerId: body.billingCustomerId, subscriptionId: body.billingSubscriptionId})
    return toAdminFamily(await adminFamilyById(family.id))
})
