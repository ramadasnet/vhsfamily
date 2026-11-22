import {count, desc, like, or} from "drizzle-orm"
import type {AdminPage, AdminUser} from "~~/shared/types/admin"

export default defineEventHandler(async (event): Promise<AdminPage<AdminUser>> => {
    await requireAdmin(event)
    const {q, page, pageSize} = await getValidatedQuery(event, adminPagination.parse)
    const where = q ? or(like(tables.users.name, `%${q}%`), like(tables.users.email, `%${q}%`), like(tables.users.id, `%${q}%`)) : undefined
    const [rows, [total]] = await Promise.all([
        db.select().from(tables.users).where(where).orderBy(desc(tables.users.createdAt), tables.users.id).limit(pageSize).offset((page - 1) * pageSize),
        db.select({n: count()}).from(tables.users).where(where)
    ])
    return {items: await Promise.all(rows.map(toAdminUser)), total: total?.n ?? 0, page, pageSize}
})
