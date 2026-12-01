import {runTask} from "nitropack/runtime"
import {eq} from "drizzle-orm"

export default defineNitroPlugin((nitro) => {
    if (import.meta.dev) return
    let running = false
    let lastDay = ""

    async function tick() {
        if (running || !creemEnabled()) return
        const time = now()
        if (time.getUTCHours() < 2) return
        const day = time.toISOString().slice(0, 10)
        if (day === lastDay) return
        running = true
        try {
            const claim = await db.insert(tables.billingStorageRuns).values({day}).onConflictDoNothing().returning()
            if (claim.length) {
                try {
                    await runTask("billing:storage", {payload: {day}})
                } catch (error) {
                    await db.delete(tables.billingStorageRuns).where(eq(tables.billingStorageRuns.day, day))
                    throw error
                }
            }
            lastDay = day
        } catch (error) {
            console.error(`[billing:storage] ${day} failed`, error)
        } finally {
            running = false
        }
    }

    const interval = setInterval(() => void tick(), 60_000)
    interval.unref()
    nitro.hooks.hook("close", () => clearInterval(interval))
    void tick()
})
