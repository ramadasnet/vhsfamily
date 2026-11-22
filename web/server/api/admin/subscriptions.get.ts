import {count, desc, eq, isNotNull, or} from "drizzle-orm"
import type {AdminSubscriptions} from "~~/shared/types/admin"

export default defineEventHandler(async (event): Promise<AdminSubscriptions> => {
    await requireAdmin(event)
    const {page, pageSize} = await getValidatedQuery(event, adminPagination.parse)
    const where = or(eq(tables.families.plan, "premium"), isNotNull(tables.families.billingCustomerId), isNotNull(tables.families.billingSubscriptionId))
    const [families, [total]] = await Promise.all([
        db.select().from(tables.families).where(where).orderBy(desc(tables.families.createdAt), tables.families.id).limit(pageSize).offset((page - 1) * pageSize),
        db.select({n: count()}).from(tables.families).where(where)
    ])
    const items = await Promise.all(families.map(async (family) => {
        const owners = await db.select().from(tables.users).where(eq(tables.users.familyId, family.id)).orderBy(tables.users.createdAt)
        return {...await toAdminFamily(family), ownerEmail: owners.find((u) => u.role === "owner")?.email ?? null}
    }))
    return {items, total: total?.n ?? 0, page, pageSize, billingEnabled: creemEnabled(), promoEndsAt: PREMIUM_PROMO_ENDS_AT, premiumPromoActive: premiumPromoActive()}
})
