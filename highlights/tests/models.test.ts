import {describe, expect, test} from "bun:test"
import {judgeStills, writeWords} from "../src/models"

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])

function fakeEnv(run: (model: string, input: Record<string, unknown>) => Promise<unknown>, keys = ["s1.jpg", "s2.jpg"]) {
    const stored = new Map(keys.map((key) => [key, jpeg]))
    return {
        MEDIA: {
            async get(key: string) {
                const bytes = stored.get(key)
                return bytes ? ({arrayBuffer: async () => bytes.buffer} as unknown as R2ObjectBody) : null
            }
        },
        AI: {run}
    }
}

describe("writeWords", () => {
    test("returns sanitised title and subtitle with token usage", async () => {
        const calls: Array<{model: string; input: Record<string, unknown>}> = []
        const env = fakeEnv(async (model, input) => {
            calls.push({model, input})
            return {
                choices: [{message: {content: JSON.stringify({title: "  Summer\nDays  " + "x".repeat(80), subtitle: "July\u0007 2024"})}}],
                usage: {prompt_tokens: 420, completion_tokens: 18}
            }
        })
        const result = await writeWords(env, {model: "@cf/google/gemma-4-26b-a4b-it", stills: ["s1.jpg"], want: "title", facts: {album: "Trip"}, language: "English"})
        expect(result?.usage).toEqual({input: 420, output: 18})
        expect(result?.title).toHaveLength(60)
        expect(result?.title?.startsWith("Summer Days ")).toBe(true)
        expect(result?.subtitle).toBe("July 2024")
        expect(calls[0]!.input.chat_template_kwargs).toEqual({enable_thinking: false})
    })

    test("handles captions and treats invalid JSON as an empty answer while still counting usage", async () => {
        const good = fakeEnv(async () => ({
            response: {captions: ["First\nline", ""]},
            usage: {input_tokens: 200, output_tokens: 30}
        }))
        const captions = await writeWords(good, {model: "any-model", stills: ["s1.jpg", "s2.jpg"], want: "captions", facts: {}, language: "Portuguese"})
        expect(captions).toEqual({usage: {input: 200, output: 30}, captions: ["First line", ""]})

        const bad = fakeEnv(async () => ({choices: [{message: {content: "not json"}}], usage: {prompt_tokens: 100, completion_tokens: 5}}))
        const failed = await writeWords(bad, {model: "any-model", stills: ["s1.jpg"], want: "title", facts: {}, language: "English"})
        expect(failed).toEqual({usage: {input: 100, output: 5}, title: "", subtitle: ""})
    })
})

describe("judgeStills", () => {
    test("uses Clef question format for clef-* models and tolerates per-still errors", async () => {
        const calls: Record<string, unknown>[] = []
        const env = fakeEnv(async (_model, input) => {
            calls.push(input)
            if (calls.length === 2) throw new Error("timeout")
            return {answers: {keep: {score: 3}, junk: {noul: 0.2}}, usage: {input_tokens: 150, output_tokens: 0}}
        })
        const result = await judgeStills(env, {model: "@cf/cloudflare/clef-flash", stills: ["s1.jpg", "s2.jpg"]})
        expect(calls[0]!.model).toBe("clef-flash")
        expect(calls[0]!.questions).toBeDefined()
        expect(result.usage).toEqual({input: 150, output: 0})
        expect(result.verdicts.filter(Boolean)).toEqual([{keep: 0.75, junk: 0.2}])
        expect(result.verdicts.filter((v) => v === null)).toHaveLength(1)
    })

    test("uses JSON chat schema for non-Clef models and clamps scores", async () => {
        const env = fakeEnv(async () => ({
            choices: [{message: {content: JSON.stringify({keep: 9, junk: -1})}}],
            usage: {prompt_tokens: 80, completion_tokens: 10}
        }))
        const result = await judgeStills(env, {model: "@cf/google/gemma-4-26b-a4b-it", stills: ["s1.jpg"]})
        expect(result).toEqual({usage: {input: 80, output: 10}, verdicts: [{keep: 1, junk: 0}]})
    })

    test("returns null verdict for null, blank, or non-numeric judge scores", async () => {
        const badAnswers = [
            {answers: {keep: {score: null}, junk: {noul: 0.2}}, usage: {input_tokens: 10, output_tokens: 0}},
            {answers: {keep: {score: ""}, junk: {noul: false}}, usage: {input_tokens: 10, output_tokens: 0}},
            {answers: {keep: {score: "   "}, junk: {noul: []}}, usage: {input_tokens: 10, output_tokens: 0}}
        ]
        let idx = 0
        const env = fakeEnv(async () => badAnswers[idx++]!, ["s1.jpg", "s2.jpg", "s3.jpg"])
        const result = await judgeStills(env, {model: "@cf/cloudflare/clef-flash", stills: ["s1.jpg", "s2.jpg", "s3.jpg"]})
        expect(result.verdicts).toEqual([null, null, null])
    })
})
