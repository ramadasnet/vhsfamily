import type {Family} from "../../db/schema"
import {highlightSettings, type HighlightSettings} from "./settings"

/** An error the clients can recognise by its code. */
export const refuse = (statusCode: number, code: string, statusMessage: string) => createError({statusCode, statusMessage, data: {code}})

/** The settings, when this server can make films and the feature is switched on. */
export const cloudSettings = () => {
    const cfg = optionalWorkerBinding("HIGHLIGHTS") && optionalWorkerBinding("HIGHLIGHT_STEPS") ? highlightSettings() : null
    return cfg?.enabled ? cfg : null
}

/** Everything a new film, re-edit or music upload needs from the server, the family and its plan. */
export function requireCloud(family: Family): HighlightSettings {
    const cfg = cloudSettings()
    if (!cfg) throw refuse(404, "highlights_off", "Cloud highlights aren't available")
    if (family.deletingAt) throw createError({statusCode: 409, statusMessage: "This family is being deleted"})
    if (effectivePlan(family.plan) !== "premium") throw refuse(402, "premium_required", "Cloud highlights are part of Premium")
    return cfg
}
