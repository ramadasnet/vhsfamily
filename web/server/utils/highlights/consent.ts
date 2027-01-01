import type {HighlightConsentText} from "~~/shared/types"
import {messageLoaders, translate, type Locale, type MessageKey} from "../../../shared/i18n"
import {aiSteps, type HighlightSettings} from "./settings"

/** What a member agrees to, in the website's words. Built from the same settings as its version, so the two always belong together. */
export async function highlightConsentText(cfg: HighlightSettings, locale: Locale): Promise<HighlightConsentText> {
    const messages = await messageLoaders[locale]()
    const text = (key: string, count?: number) => translate(messages, locale, `highlights.consent.${key}` as MessageKey, {count})
    const steps = aiSteps(cfg)
    const words = steps.includes("title") || steps.includes("caption")
    return {
        version: cfg.consent.version,
        title: text("title"),
        intro: text("intro"),
        sections: [
            {title: text("analysisTitle"), text: text("analysis")},
            {title: text("keepTitle"), text: text("keep", cfg.draft.days)},
            {title: text("withdrawTitle"), text: text("withdrawText")}
        ],
        people: text("people"),
        ai: steps.length ? {
            title: text("aiTitle"),
            label: text("aiLabel"),
            intro: text("aiUses"),
            uses: steps.map((step) => text(`aiSteps.${step}`)),
            details: [text("aiStills"), ...(words ? [text("aiFacts")] : []), text("aiTraining")]
        } : null,
        policy: text("policy"),
        policyUrl: "/privacy"
    }
}
