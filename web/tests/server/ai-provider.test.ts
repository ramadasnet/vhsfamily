import {afterAll, afterEach, beforeAll, expect, spyOn, test} from "bun:test"
import {aiSettings, type AiEndpoint} from "../../server/utils/runtime-settings"
import {loadSettings} from "../../server/utils/settings"

// Nitro auto-imports these globals in the server bundle; stub them for the module under test.
const globals = globalThis as Record<string, unknown>
let ai: {text: AiEndpoint; image: AiEndpoint}
const stubbedGlobals: Record<string, unknown> = {
    createError: (input: {statusCode: number; statusMessage: string}) => Object.assign(new Error(input.statusMessage), input),
    publicRuntimeConfig: () => ({ai, public: {siteUrl: "https://vhsfamily.com", appName: "VHS Family"}})
}
const previousGlobals = new Map<string, {existed: boolean; value: unknown}>()

beforeAll(() => {
    for (const [key, value] of Object.entries(stubbedGlobals)) {
        previousGlobals.set(key, {existed: Object.hasOwn(globals, key), value: globals[key]})
        globals[key] = value
    }
})

afterAll(() => {
    for (const [key, prev] of previousGlobals) {
        if (prev.existed) globals[key] = prev.value
        else delete globals[key]
    }
})

const fetchSpy = spyOn(globalThis, "fetch")
const errorSpy = spyOn(console, "error").mockImplementation(() => {})
afterEach(() => {
    fetchSpy.mockReset()
    errorSpy.mockClear()
})

const {completeText, generateImage, aiImageEnabled, aiTextEnabled} = await import("../../server/utils/ai/provider")

// Ambient VHS_* variables would override the fixture, so hide them while resolving.
const resolve = (vhs: Record<string, unknown>) => {
    const ambient = Object.entries(process.env).filter(([key]) => key.startsWith("VHS_"))
    for (const [key] of ambient) delete process.env[key]
    try {
        return aiSettings(loadSettings(true, false, false, {VHS: vhs}))
    } finally {
        for (const [key, value] of ambient) process.env[key] = value
    }
}

test("legacy OpenRouter settings keep working without any ai_* setting", () => {
    const {text, image} = resolve({openrouter: {api: {key: "or-key"}}})
    expect(text).toEqual({
        provider: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        imageApi: "openrouter",
        apiKey: "or-key",
        model: "google/gemini-2.5-flash",
        headers: {}
    })
    expect(image).toMatchObject({provider: "openrouter", apiKey: "or-key", model: "google/gemini-2.5-flash-image", imageApi: "openrouter"})
    expect(aiTextEnabled(text) && aiImageEnabled(image)).toBe(true)
})

test("no key means AI features are disabled", () => {
    const {text, image} = resolve({})
    expect(aiTextEnabled(text)).toBe(false)
    expect(aiImageEnabled(image)).toBe(false)
})

test("generic ai_* settings win over legacy OpenRouter settings", () => {
    const {text, image} = resolve({
        openrouter: {api: {key: "or-key"}},
        ai: {provider: "openai", api: {key: "sk-1"}, headers: '{"OpenAI-Organization":"org-1"}', text: {model: "gpt-4o-mini"}, image: {model: "gpt-image-1"}}
    })
    expect(text).toEqual({
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        imageApi: "openai",
        apiKey: "sk-1",
        model: "gpt-4o-mini",
        headers: {"OpenAI-Organization": "org-1"}
    })
    expect(image).toEqual({...text, model: "gpt-image-1"})
})

test("an OpenRouter ai_api_key overrides the legacy key and keeps the legacy models", () => {
    const {text, image} = resolve({openrouter: {api: {key: "old"}}, ai: {api: {key: "new"}}})
    expect(text).toMatchObject({provider: "openrouter", apiKey: "new", model: "google/gemini-2.5-flash"})
    expect(image).toMatchObject({apiKey: "new", model: "google/gemini-2.5-flash-image"})
})

test("a custom base URL needs its own models and never inherits the OpenRouter key", () => {
    const {text, image} = resolve({openrouter: {api: {key: "or-key"}}, ai: {base: {url: "http://localhost:11434/v1/"}, text: {model: "llama3.2"}}})
    expect(text).toMatchObject({provider: "custom", baseUrl: "http://localhost:11434/v1", apiKey: "", model: "llama3.2", imageApi: "openai"})
    expect(image).toMatchObject({apiKey: "", model: ""})
})

test("images can use a separate provider, falling back to the legacy OpenRouter settings", () => {
    const {text, image} = resolve({
        openrouter: {api: {key: "or-key"}},
        ai: {provider: "groq", api: {key: "gsk"}, text: {model: "llama-3.3-70b-versatile"}, image: {provider: "openrouter"}}
    })
    expect(text).toMatchObject({baseUrl: "https://api.groq.com/openai/v1", apiKey: "gsk"})
    expect(image).toMatchObject({provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1", apiKey: "or-key", model: "google/gemini-2.5-flash-image", headers: {}})

    const gateway = resolve({
        ai: {
            provider: "openai",
            api: {key: "sk"},
            image: {provider: "openrouter", base: {url: "https://gateway.ai.cloudflare.com/v1/acc/gw/openrouter"}, api: {key: "or"}, headers: {"cf-aig-authorization": "Bearer cf"}}
        }
    }).image
    expect(gateway).toMatchObject({imageApi: "openrouter", apiKey: "or", headers: {"cf-aig-authorization": "Bearer cf"}})
})

test("invalid header JSON is ignored with a warning that omits the value", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {})
    try {
        expect(resolve({ai: {headers: "secret-not-json"}}).text.headers).toEqual({})
        expect(String(warn.mock.calls[0]?.[0])).toContain("VHS_ai_headers")
        expect(String(warn.mock.calls[0]?.[0])).not.toContain("secret-not-json")
    } finally {
        warn.mockRestore()
    }
})

const png = btoa("png-bytes")
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers: {"content-type": "application/json"}})
const sent = (call = 0) => {
    const [url, init] = fetchSpy.mock.calls[call] as [string, RequestInit]
    return {url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body))}
}

test("OpenRouter images use /images with references and attribution headers", async () => {
    ai = resolve({openrouter: {api: {key: "or-key"}}})
    fetchSpy.mockResolvedValueOnce(json({data: [{b64_json: png, media_type: "image/png"}], usage: {cost: 0.04}}))
    const image = await generateImage({prompt: "cover", references: ["data:image/jpeg;base64,AA=="], aspectRatio: "16:9"})
    const {url, headers, body} = sent()
    expect(url).toBe("https://openrouter.ai/api/v1/images")
    expect(headers).toMatchObject({"Authorization": "Bearer or-key", "HTTP-Referer": "https://vhsfamily.com", "X-Title": "VHS Family"})
    expect(body).toEqual({
        model: "google/gemini-2.5-flash-image",
        prompt: "cover",
        aspect_ratio: "16:9",
        output_format: "png",
        input_references: [{type: "image_url", image_url: {url: "data:image/jpeg;base64,AA=="}}]
    })
    expect(new TextDecoder().decode(image.bytes)).toBe("png-bytes")
    expect(image.costUsd).toBe(0.04)
})

test("OpenAI-style images use /images/generations without OpenRouter headers and download URL results", async () => {
    ai = resolve({ai: {provider: "together", api: {key: "tg"}, headers: '{"X-Extra":"1"}', image: {model: "black-forest-labs/FLUX.1-schnell"}}})
    fetchSpy.mockResolvedValueOnce(json({data: [{url: "https://cdn.example/image.jpg"}]}))
    fetchSpy.mockResolvedValueOnce(new Response("jpg-bytes", {headers: {"content-type": "image/jpeg"}}))
    const image = await generateImage({prompt: "cover", references: ["data:image/jpeg;base64,AA=="], aspectRatio: "16:9"})
    const {url, headers, body} = sent()
    expect(url).toBe("https://api.together.xyz/v1/images/generations")
    expect(headers).toEqual({"X-Extra": "1", "Authorization": "Bearer tg", "Content-Type": "application/json"})
    expect(body).toEqual({model: "black-forest-labs/FLUX.1-schnell", prompt: "cover", n: 1, size: "1536x1024"})
    expect(fetchSpy.mock.calls[1]?.[0]).toBe("https://cdn.example/image.jpg")
    expect(image).toMatchObject({mimeType: "image/jpeg", costUsd: null})
})

test("text completions post to /chat/completions", async () => {
    ai = resolve({ai: {provider: "deepseek", api: {key: "ds"}, text: {model: "deepseek-chat"}}})
    fetchSpy.mockResolvedValueOnce(json({choices: [{message: {content: " hello "}}]}))
    expect(await completeText("hi", {system: "be brief"})).toBe("hello")
    const {url, body} = sent()
    expect(url).toBe("https://api.deepseek.com/v1/chat/completions")
    expect(body).toEqual({
        model: "deepseek-chat",
        messages: [
            {role: "system", content: "be brief"},
            {role: "user", content: "hi"}
        ]
    })
})

test("provider errors are logged with status and reason, without the key, and users get a friendly message", async () => {
    ai = resolve({ai: {provider: "openai", api: {key: "sk-secret"}, image: {model: "gpt-image-1"}}})
    fetchSpy.mockResolvedValueOnce(json({error: {message: "Incorrect API key provided: sk-secret"}}, 401))
    const error = await generateImage({prompt: "cover"}).catch((e: unknown) => e as {statusCode: number; message: string})
    expect(error).toMatchObject({statusCode: 502, message: "We couldn't create the cover right now. Please try again later."})
    const logged = String(errorSpy.mock.calls[0]?.[0])
    expect(logged).toContain("[ai] openai image generation failed: 401")
    expect(logged).toContain("Incorrect API key")
    expect(logged).not.toContain("sk-secret")
})

test("an unconfigured provider fails before any request", async () => {
    ai = resolve({})
    await expect(generateImage({prompt: "cover"})).rejects.toMatchObject({statusCode: 503})
    await expect(completeText("hi")).rejects.toMatchObject({statusCode: 503})
    expect(fetchSpy).not.toHaveBeenCalled()
})
