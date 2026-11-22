import {count, eq} from "drizzle-orm"
import type {AdminUserDetail} from "~~/shared/types/admin"

export default defineEventHandler(async (event): Promise<AdminUserDetail> => {
    await requireAdmin(event)
    const user = await adminUserById(adminRouteId(event))
    const dto = await toAdminUser(user)
    const [uploads] = await db.select({n: count()}).from(tables.videos).where(eq(tables.videos.uploadedById, user.id))
    return {user: dto, family: await toAdminFamily(await adminFamilyById(user.familyId)), providers: dto.providers, videoUploadCount: uploads?.n ?? 0}
})
