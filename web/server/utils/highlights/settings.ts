import {z} from "zod"
import type {HighlightAiStep} from "~~/shared/types"

// Overrides arrive as text. An empty one is a mistake, not a zero.
const amount = z.union([z.number(), z.string().trim().min(1).transform(Number)]).pipe(z.number().min(0))
const count = amount.pipe(z.int())
/** Empty or `off`: this step is done without a model. */
const model = z.object({model: z.string().trim().transform((name) => (name === "off" ? "" : name)), price: z.object({input: amount, output: amount})})

const schema = z.object({
    enabled: z.union([z.boolean(), z.enum(["true", "false"]).transform((value) => value === "true")]),
    limit: z.object({films: count, edits: count, concurrent: count, items: count}),
    budget: z.object({film: amount, family: amount, monthly: amount}),
    title: model,
    caption: model,
    judge: model.extend({weight: amount.pipe(z.number().max(1)), limit: count}),
    container: z.object({size: z.string().min(1), cores: count.pipe(z.number().positive()), price: z.object({second: amount, cpu: amount})}),
    draft: z.object({days: amount.pipe(z.number().positive())}),
    music: z.object({files: count, megabytes: amount, seconds: z.object({min: amount, max: amount}).refine(({min, max}) => min <= max)}),
    consent: z.object({version: z.coerce.string().min(1).max(60)})
})

export type HighlightSettings = z.infer<typeof schema>

/** The steps an AI model has a part in, for members who agree to that. */
export const aiSteps = ({title, caption, judge}: Pick<HighlightSettings, "title" | "caption" | "judge">): HighlightAiStep[] =>
    [...(title.model ? ["title" as const] : []), ...(caption.model ? ["caption" as const] : []), ...(judge.model && judge.weight > 0 ? ["judge" as const] : [])]

export const parseHighlights = (section: unknown) => schema.safeParse(section)

/** The `highlights` section of settings.json with its overrides. A value that makes no sense turns the feature off instead of lifting a limit. */
export function highlightSettings(): HighlightSettings | null {
    const parsed = parseHighlights(publicRuntimeConfig().highlights)
    if (parsed.success) {
        // Switching on another AI step changes what people agree to, so everyone is asked again.
        const {consent, ...cfg} = parsed.data
        return {...cfg, consent: {version: [consent.version, ...aiSteps(cfg)].join("+")}}
    }
    console.error(`[highlights] off: invalid ${parsed.error.issues.map((issue) => `VHS_highlights_${issue.path.join("_")}`).join(", ")}`)
    return null
}

/** Money is counted in whole millionths of a US dollar. */
export const toMicros = (dollars: number) => Math.round(dollars * 1_000_000)

/** What a model call cost, at the configured price per million tokens. */
export const modelCost = (usage: {input: number; output: number}, price: {input: number; output: number}) => Math.ceil(usage.input * price.input + usage.output * price.output)
