import type {AdminMe} from "~~/shared/types/admin"

export default defineEventHandler(async (event): Promise<AdminMe> => {
    const {user} = await requireAdmin(event)
    return {email: user.email, name: user.name}
})
