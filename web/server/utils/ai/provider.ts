/**
 * Thin client for OpenAI-compatible providers (see `aiSettings` for the settings).
 * Text uses `POST {base}/chat/completions`. Images use OpenRouter's `POST {base}/images`,
 * which accepts reference frames, or the OpenAI `POST {base}/images/generations`, which is prompt-only.
 */
import type {AiEndpoint} from "../runtime-settings"

export interface GenerateImageOptions {
    prompt: string
    /** Reference images as data URLs or https URLs (OpenRouter style only). */
    references?: string[]
    aspectRatio?: "1:1" | "16:9" | "9:16" | "4:3" | "3:4" | "2:3" | "3:2"
    model?: string
}

export interface GeneratedImage {
    bytes: Uint8Array
    mimeType: string
    model: string
    costUsd: number | null
}

type CallResult<T> = {ok: true; data: T} | {ok: false; status: number; reason: string}

/** OpenAI image sizes closest to each aspect ratio (gpt-image sizes). */
const openAiSizes: Record<NonNullable<GenerateImageOptions["aspectRatio"]>, string> = {
    "1:1": "1024x1024",
    "16:9": "1536x1024",
    "4:3": "1536x1024",
    "3:2": "1536x1024",
    "9:16": "1024x1536",
    "3:4": "1024x1536",
    "2:3": "1024x1536"
}

/** DALL-E models only accept their own sizes: DALL-E 3 has 1024x1024, 1792x1024 and 1024x1792; DALL-E 2 only squares. */
function openAiSize(model: string, aspectRatio: NonNullable<GenerateImageOptions["aspectRatio"]>) {
    const size = openAiSizes[aspectRatio]
    if (model.startsWith("dall-e-2") || size === "1024x1024") return "1024x1024"
    if (model.startsWith("dall-e-3")) return size === "1536x1024" ? "1792x1024" : "1024x1792"
    return size
}

export function aiTextEnabled(cfg = publicRuntimeConfig().ai.text) {
    return !!(cfg.baseUrl && cfg.apiKey && cfg.model)
}

export function aiImageEnabled(cfg = publicRuntimeConfig().ai.image) {
    return !!(cfg.baseUrl && cfg.apiKey && cfg.model)
}

export function aiHeaders(endpoint: AiEndpoint) {
    const headers: Record<string, string> = {...endpoint.headers, "Authorization": `Bearer ${endpoint.apiKey}`, "Content-Type": "application/json"}
    // OpenRouter's optional app attribution; other providers get only the configured headers.
    if (URL.parse(endpoint.baseUrl)?.hostname === "openrouter.ai") {
        const {public: site} = publicRuntimeConfig()
        headers["HTTP-Referer"] = site.siteUrl
        headers["X-Title"] = site.appName
    }
    return headers
}

/** Builds the image request for the endpoint's API style. */
export function imageRequest(endpoint: AiEndpoint, opts: GenerateImageOptions, withReferences = true) {
    const model = opts.model || endpoint.model
    const body: Record<string, unknown> =
        endpoint.imageApi === "openrouter"
            ? {model, prompt: opts.prompt, aspect_ratio: opts.aspectRatio ?? "16:9", output_format: "png"}
            : {model, prompt: opts.prompt, n: 1, size: openAiSize(model, opts.aspectRatio ?? "16:9")}
    if (endpoint.imageApi === "openrouter" && withReferences && opts.references?.length) {
        body.input_references = opts.references.map((url) => ({type: "image_url", image_url: {url}}))
    }
    return {url: `${endpoint.baseUrl}${endpoint.imageApi === "openrouter" ? "/images" : "/images/generations"}`, body}
}

export async function generateImage(opts: GenerateImageOptions): Promise<GeneratedImage> {
    const endpoint = publicRuntimeConfig().ai.image
    if (!aiImageEnabled(endpoint)) {
        throw createError({statusCode: 503, statusMessage: "AI covers are not available right now"})
    }

    let request = imageRequest(endpoint, opts)
    let result = await callProvider<ImagesResponse>(endpoint, request.url, request.body)

    // Some endpoints reject reference images; retry once with the prompt only.
    if (!result.ok && request.body.input_references) {
        request = imageRequest(endpoint, opts, false)
        result = await callProvider<ImagesResponse>(endpoint, request.url, request.body)
    }

    const image = result.ok ? await readImage(result.data.data?.[0]) : null
    if (!result.ok || !image) {
        logProviderError(endpoint, "image generation", result.ok ? {status: 200, reason: "response has no image"} : result)
        throw createError({statusCode: 502, statusMessage: "We couldn't create the cover right now. Please try again later."})
    }

    return {
        ...image,
        model: String(request.body.model),
        costUsd: result.data.usage?.cost ?? null
    }
}

interface ImagesResponse {
    data?: Array<{b64_json?: string; url?: string; media_type?: string}>
    usage?: {cost?: number}
}

/** Images come back as base64 (OpenRouter, gpt-image) or as a short-lived URL (DALL-E, Together and others by default). */
async function readImage(item: NonNullable<ImagesResponse["data"]>[number] | undefined) {
    if (item?.b64_json) return {bytes: base64ToBytes(item.b64_json), mimeType: item.media_type || "image/png"}
    if (!item?.url) return null
    const res = await fetch(item.url).catch(() => null)
    if (!res?.ok) return null
    return {bytes: new Uint8Array(await res.arrayBuffer()), mimeType: res.headers.get("content-type") || "image/png"}
}

async function callProvider<T>(endpoint: AiEndpoint, url: string, body: Record<string, unknown>): Promise<CallResult<T>> {
    const res = await fetch(url, {method: "POST", headers: aiHeaders(endpoint), body: JSON.stringify(body)}).catch((error: unknown) => error as Error)
    if (res instanceof Error) return {ok: false, status: 0, reason: res.message}
    if (!res.ok) return {ok: false, status: res.status, reason: await res.text().catch(() => "")}
    return {ok: true, data: (await res.json()) as T}
}

function logProviderError(endpoint: AiEndpoint, action: string, {status, reason}: {status: number; reason: string}) {
    // Some providers quote the rejected key in the error body; never log it.
    const detail = (endpoint.apiKey ? reason.replaceAll(endpoint.apiKey, "[redacted]") : reason).replace(/\s+/g, " ").slice(0, 300)
    console.error(`[ai] ${endpoint.provider} ${action} failed: ${status} ${detail}`.trim())
}

/**
 * Small helper for text completions (used to summarise album contents into a
 * good image prompt; also the entry point for future "AI story" scripts).
 */
export async function completeText(prompt: string, opts: {model?: string; system?: string} = {}): Promise<string> {
    const endpoint = publicRuntimeConfig().ai.text
    if (!aiTextEnabled(endpoint)) throw createError({statusCode: 503, statusMessage: "AI features are not available right now"})

    const result = await callProvider<{choices?: Array<{message?: {content?: string}}>}>(endpoint, `${endpoint.baseUrl}/chat/completions`, {
        model: opts.model || endpoint.model,
        messages: [...(opts.system ? [{role: "system", content: opts.system}] : []), {role: "user", content: prompt}]
    })
    if (!result.ok) {
        logProviderError(endpoint, "text completion", result)
        throw createError({statusCode: 502, statusMessage: "The AI service is not responding right now. Please try again later."})
    }
    return result.data.choices?.[0]?.message?.content?.trim() ?? ""
}

export function base64ToBytes(b64: string): Uint8Array {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
}

export function bytesToBase64(bytes: Uint8Array): string {
    let s = ""
    const chunk = 0x8000
    for (let i = 0; i < bytes.length; i += chunk) {
        s += String.fromCharCode(...bytes.subarray(i, i + chunk))
    }
    return btoa(s)
}
