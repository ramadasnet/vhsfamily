// Log which variables the Bun preload loaded from Infisical, and drop the
// startup metadata so it is not kept around in the environment.
import { infisicalLoadedKeysEnv } from '../utils/infisical'

export default defineNitroPlugin(() => {
  const loadedKeysJson = process.env[infisicalLoadedKeysEnv]
  delete process.env[infisicalLoadedKeysEnv]
  if (!loadedKeysJson) {
    return
  }
  try {
    const loadedKeys: unknown = JSON.parse(loadedKeysJson)
    if (Array.isArray(loadedKeys) && loadedKeys.every((key) => typeof key === 'string')) {
      console.info(`[infisical] Loaded keys: ${loadedKeys.join(', ') || '(none)'}`)
    } else {
      console.warn('[infisical] Invalid loaded-key startup metadata')
    }
  } catch {
    console.warn('[infisical] Invalid loaded-key startup metadata')
  }
})
