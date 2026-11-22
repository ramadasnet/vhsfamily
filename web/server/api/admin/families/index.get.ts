import {and, count, desc, eq, like, or} from "drizzle-orm"
import {z} from "zod"
import type {AdminFamily, AdminPage} from "~~/shared/types/admin"

const querySchema = adminPagination.extend({plan: z.enum(["free", "premium"]).optional()})

export default defineEventHandler(async (event): Promise<AdminPage<AdminFamily>> => {
    await requireAdmin(event)
    const {q, plan, page, pageSize} = await getValidatedQuery(event, querySchema.parse)
    const where = and(q ? or(like(tables.families.name, `%${q}%`), like(tables.families.id, `%${q}%`)) : undefined, plan ? eq(tables.families.plan, plan) : undefined)
    const [rows, [total]] = await Promise.all([
        db.select().from(tables.families).where(where).orderBy(desc(tables.families.createdAt), tables.families.id).limit(pageSize).offset((page - 1) * pageSize),
        db.select({n: count()}).from(tables.families).where(where)
    ])
    return {items: await Promise.all(rows.map(toAdminFamily)), total: total?.n ?? 0, page, pageSize}
})
