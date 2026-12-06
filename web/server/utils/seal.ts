import { defaults, seal, unseal } from 'iron-webcrypto'

/**
 * Encrypt/sign small payloads so they can round-trip through the client
 * (e.g. provider media URLs that must not be tampered with). Uses the same
 * secret as the session cookie.
 */
function password(): string {
  const pwd = publicRuntimeConfig().session.password
  if (!pwd || pwd.length < 32) {
    throw createError({ statusCode: 500, statusMessage: 'VHS_session_password must be set (min 32 chars)' })
  }
  return pwd
}

export async function sealData(data: unknown, ttlMs = 60 * 60 * 1000): Promise<string> {
  // iron-webcrypto 2 only seals plain JSON values (no Date etc.); unsealing returns JSON anyway.
  return seal(JSON.parse(JSON.stringify(data)), password(), { ...defaults, ttl: ttlMs })
}

export async function unsealData<T>(token: string): Promise<T> {
  try {
    return (await unseal(token, password(), defaults)) as T
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid or expired reference' })
  }
}
