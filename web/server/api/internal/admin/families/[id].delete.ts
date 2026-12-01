import type {AdminMutationResult} from "~~/shared/types/admin"

export default defineEventHandler(async (event): Promise<AdminMutationResult> => {
    const {family: ownFamily} = await requireAdmin(event)
    const family = await adminFamilyById(adminRouteId(event))
    if (family.id === ownFamily.id) throw createError({statusCode: 400, statusMessage: "Cannot delete your own family"})
    await deleteAdminFamily(family.id)
    return {ok: true}
})
