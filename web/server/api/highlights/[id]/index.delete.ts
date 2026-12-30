import {eq} from "drizzle-orm"

/** Deletes a cloud film, also while it is being made. A film saved to the album stays there. */
export default defineEventHandler(async (event) => {
    const {user, family} = await requireUser(event)
    const job = await requireHighlight(user, family, getRouterParam(event, "id")!)
    await discardHighlights(eq(tables.highlightJobs.id, job.id))
    return sendNoContent(event)
})
