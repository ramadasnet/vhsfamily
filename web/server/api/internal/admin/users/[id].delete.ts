import {eq} from "drizzle-orm"
import type {AdminMutationResult} from "~~/shared/types/admin"

export default defineEventHandler(async (event): Promise<AdminMutationResult> => {
    const {user: admin, family: ownFamily} = await requireAdmin(event)
    const user = await adminUserById(adminRouteId(event))
    if (user.id === admin.id) throw createError({statusCode: 400, statusMessage: "Cannot delete yourself"})
    const remaining = await adminRemainingMembers(user)
    const successor = remaining.find((u) => u.role === "owner") ?? remaining[0]
    if (!successor) {
        if (user.familyId === ownFamily.id) throw createError({statusCode: 400, statusMessage: "Cannot delete your own family"})
        await deleteFamily(await adminFamilyById(user.familyId), {lastUser: user})
    } else {
        await db.batch([
            ...reassignAdminContent(user.id, successor.id),
            ...(successor.role !== "owner" ? [db.update(tables.users).set({role: "owner"}).where(eq(tables.users.id, successor.id))] : []),
            db.delete(tables.users).where(eq(tables.users.id, user.id))
        ])
    }
    return {ok: true}
})
