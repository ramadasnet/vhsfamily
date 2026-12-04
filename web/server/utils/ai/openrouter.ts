/**
 * Thin OpenRouter client. Image generation uses the dedicated Image API
 * (`POST /api/v1/images`), which accepts optional reference images so covers
 * can be grounded in actual frames from the album's videos.
 */

const OPENROUTER_BASE = 'https://openrouter.ai/api/v1'

export interface GenerateImageOptions {
  prompt: string
  /** Reference images as data URLs or https URLs. */
  references?: string[]
  aspectRatio?: '1:1' | '16:9' | '9:16' | '4:3' | '3:4' | '2:3' | '3:2'
  model?: string
}

export interface GeneratedImage {
  bytes: Uint8Array
  mimeType: string
  model: string
  costUsd: number | null
}

function headers(apiKey: string) {
  const cfg = publicRuntimeConfig()
  return {
    'Authorization': `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    'HTTP-Referer': cfg.public.siteUrl,
    'X-Title': cfg.public.appName,
  }
}

export function isOpenRouterConfigured(): boolean {
  return !!publicRuntimeConfig().openrouter.apiKey
}

export async function generateImage(opts: GenerateImageOptions): Promise<GeneratedImage> {
  const cfg = publicRuntimeConfig()
  const apiKey = cfg.openrouter.apiKey
  if (!apiKey) {
    throw createError({ statusCode: 503, statusMessage: 'AI image generation is not configured (VHS_openrouter_api_key)' })
  }
  const model = opts.model || cfg.openrouter.imageModel

  const body: Record<string, unknown> = {
    model,
    prompt: opts.prompt,
    aspect_ratio: opts.aspectRatio ?? '16:9',
    output_format: 'png',
  }
  if (opts.references?.length) {
    body.input_references = opts.references.map(url => ({ type: 'image_url', image_url: { url } }))
  }

  let result = await callImages(apiKey, body)

  // Some endpoints reject reference images; retry once with the prompt only.
  if (!result.ok && body.input_references) {
    delete body.input_references
    result = await callImages(apiKey, body)
  }

  if (!result.ok) {
    throw createError({ statusCode: 502, statusMessage: `OpenRouter image generation failed: ${result.error}` })
  }

  const image = result.data.data?.[0]
  if (!image?.b64_json) {
    throw createError({ statusCode: 502, statusMessage: 'OpenRouter returned no image' })
  }

  return {
    bytes: base64ToBytes(image.b64_json),
    mimeType: image.media_type || 'image/png',
    model,
    costUsd: result.data.usage?.cost ?? null,
  }
}

interface ImagesResponse {
  data?: Array<{ b64_json?: string, media_type?: string }>
  usage?: { cost?: number }
}

async function callImages(
  apiKey: string,
  body: Record<string, unknown>,
): Promise<{ ok: true, data: ImagesResponse } | { ok: false, error: string }> {
  const res = await fetch(`${OPENROUTER_BASE}/images`, {
    method: 'POST',
    headers: headers(apiKey),
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    return { ok: false, error: `${res.status} ${text.slice(0, 300)}` }
  }
  return { ok: true, data: (await res.json()) as ImagesResponse }
}

/**
 * Small helper for text completions (used to summarise album contents into a
 * good image prompt; also the entry point for future "AI story" scripts).
 */
export async function completeText(prompt: string, opts: { model?: string, system?: string } = {}): Promise<string> {
  const cfg = publicRuntimeConfig()
  const apiKey = cfg.openrouter.apiKey
  if (!apiKey) throw createError({ statusCode: 503, statusMessage: 'OpenRouter is not configured' })

  const res = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
    method: 'POST',
    headers: headers(apiKey),
    body: JSON.stringify({
      model: opts.model || cfg.openrouter.textModel,
      messages: [
        ...(opts.system ? [{ role: 'system', content: opts.system }] : []),
        { role: 'user', content: prompt },
      ],
    }),
  })
  if (!res.ok) {
    throw createError({ statusCode: 502, statusMessage: `OpenRouter completion failed: ${res.status}` })
  }
  const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> }
  return json.choices?.[0]?.message?.content?.trim() ?? ''
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function bytesToBase64(bytes: Uint8Array): string {
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(s)
}
