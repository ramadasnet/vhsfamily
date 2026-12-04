import {expect, test} from "bun:test"
import {Cron} from "croner"
import {readFileSync} from "node:fs"

test("Worker storage billing starts at 02:00 UTC and can retry throughout the day", () => {
    const config = Bun.TOML.parse(readFileSync("wrangler.toml", "utf8")) as {triggers: {crons: string[]}}
    const [expression] = config.triggers.crons
    const cron = new Cron(expression!, {timezone: "UTC", paused: true})
    try {
        const next = (time: string) => cron.nextRun(new Date(time))?.toISOString()
        expect(next("2026-01-01T00:00:00Z")).toBe("2026-01-01T02:00:00.000Z")
        expect(next("2026-01-01T02:00:00Z")).toBe("2026-01-01T02:05:00.000Z")
        expect(next("2026-01-01T23:50:00Z")).toBe("2026-01-01T23:55:00.000Z")
        expect(next("2026-01-01T23:55:00Z")).toBe("2026-01-02T02:00:00.000Z")
    } finally {
        cron.stop()
    }
})
