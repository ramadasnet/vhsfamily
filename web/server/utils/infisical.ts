// Load secrets from an Infisical project into the environment at process startup.
import {isSettingsKey, loadSettings} from "./settings"

interface InfisicalSecret {
  secretKey: string
  secretValue: string
}

export const infisicalLoadedKeysEnv = 'VHS_INFISICAL_LOADED_KEYS'

/**
 * Copies the secrets of an Infisical environment into env, without replacing
 * variables that already have a value. Does nothing unless
 * VHS_INFISICAL_CLIENT_ID is set.
 * @param env Environment to read the Infisical settings from and to write the secrets to.
 * @returns Keys of the variables that were set.
 */
export async function loadInfisicalSecrets(env: Record<string, string | undefined> = process.env): Promise<string[]> {
  const { VHS_INFISICAL_CLIENT_ID: clientId, VHS_INFISICAL_CLIENT_SECRET: clientSecret, VHS_INFISICAL_PROJECT_ID: projectId } = env
  if (!clientId) {
    return []
  }
  if (!clientSecret || !projectId) {
    throw new Error('VHS_INFISICAL_CLIENT_SECRET and VHS_INFISICAL_PROJECT_ID are required when VHS_INFISICAL_CLIENT_ID is set')
  }
  const defaults = loadSettings(false).infisical
  const siteUrl = env.VHS_INFISICAL_SITE_URL || defaults.site.url

  const login = await fetch(new URL('/api/v1/auth/universal-auth/login', siteUrl), {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, clientSecret }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!login.ok) {
    throw new Error(`Infisical login failed: HTTP ${login.status}`)
  }
  const { accessToken } = (await login.json()) as { accessToken: string }

  const query = new URLSearchParams({ projectId, environment: env.VHS_INFISICAL_ENVIRONMENT || defaults.environment, secretPath: env.VHS_INFISICAL_SECRET_PATH || defaults.secret.path })
  const response = await fetch(new URL(`/api/v4/secrets?${query}`, siteUrl), { headers: { Authorization: `Bearer ${accessToken}` }, redirect: 'error', signal: AbortSignal.timeout(10_000) })
  if (!response.ok) {
    throw new Error(`Infisical secrets request failed: HTTP ${response.status}`)
  }
  const { secrets, imports = [] } = (await response.json()) as { secrets: InfisicalSecret[]; imports?: { secrets: InfisicalSecret[] }[] }

  // Secrets defined in the path itself come last, so they win over imported ones.
  const values = new Map([...imports.flatMap((item) => item.secrets), ...secrets].map((secret) => [secret.secretKey, secret.secretValue]))
  const loadedKeys: string[] = []
  for (const [key, value] of values) {
    if (isSettingsKey(key) && !env[key]) {
      env[key] = value
      loadedKeys.push(key)
    }
  }
  delete env.VHS_INFISICAL_CLIENT_SECRET

  return loadedKeys
}
