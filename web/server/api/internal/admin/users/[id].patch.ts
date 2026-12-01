import {eq} from "drizzle-orm"
import {z} from "zod"
import type {AdminUser} from "~~/shared/types/admin"

const schema = z.object({
    name: z.string().trim().min(1).max(100).optional(),
    email: z.string().trim().email().toLowerCase().nullable().optional(),
    role: z.enum(["owner", "member"]).optional(),
    familyId: z.string().min(1).optional()
}).strict().refine((body) => Object.keys(body).length > 0, "At least one field is required")

export default defineEventHandler(async (event): Promise<AdminUser> => {
    await requireAdmin(event)
    const user = await adminUserById(adminRouteId(event))
    const body = await readValidatedBody(event, schema.parse)
    const moving = body.familyId !== undefined && body.familyId !== user.familyId
    const remaining = await adminRemainingMembers(user)
    if (moving) {
        await adminFamilyById(body.familyId!)
        const destinationMembers = await db.select().from(tables.users).where(eq(tables.users.familyId, body.familyId!))
        if (!destinationMembers.some((member) => member.role === "owner")) body.role = "owner"
    }
    const leavingOwner = user.role === "owner" && (moving || body.role === "member")
    const successor = remaining.find((u) => u.role === "owner") ?? remaining[0]
    // A last owner is replaced by the earliest member. A sole member cannot be demoted;
    // moving a sole member leaves an empty family, which has no ownership requirement,
    // unless it still holds content they would lose access to.
    if (leavingOwner && !moving && !successor) throw createError({statusCode: 400, statusMessage: "A family with members needs an owner"})
    if (moving && !successor && await adminFamilyHasContent(user.familyId)) throw createError({statusCode: 409, statusMessage: "This user is the only member of a family with videos or albums. Delete that family or add another member before moving them."})
    const updates = [
        db.update(tables.users).set(body).where(eq(tables.users.id, user.id)),
        ...(leavingOwner && successor && successor.role !== "owner" ? [db.update(tables.users).set({role: "owner"}).where(eq(tables.users.id, successor.id))] : []),
        ...(moving && successor ? reassignAdminContent(user.id, successor.id) : [])
    ] as const
    await db.batch(updates)
    return toAdminUser(await adminUserById(user.id))
})
