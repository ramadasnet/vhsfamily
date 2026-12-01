import {runTask} from "nitropack/runtime"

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
            lastDay = day
            if (claim.length) await runTask("billing:storage", {payload: {day}})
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
