import { eq } from 'drizzle-orm'
import { z } from 'zod'

const schema = z.object({
  name: z.string().trim().min(1, 'Family name is required').max(60),
})

export default defineEventHandler(async (event) => {
  const { family } = await requireOwner(event)
  const body = await readValidatedBody(event, schema.parse)

  await db.update(tables.families).set({ name: body.name, updatedAt: now() }).where(eq(tables.families.id, family.id))
  const [updated] = await db.select().from(tables.families).where(eq(tables.families.id, family.id)).limit(1)
  return toFamilyDTO(updated!)
})
