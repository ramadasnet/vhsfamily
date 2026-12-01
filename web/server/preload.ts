// Passed to Bun with --preload so secrets are set before Nuxt reads the environment.
// The dev script also spawns a Nuxt child that runs this preload again; the loaded-keys
// marker makes that second run a no-op.
import { infisicalLoadedKeysEnv, loadInfisicalSecrets } from './utils/infisical'

if (!process.env[infisicalLoadedKeysEnv]) {
  if (process.env.VHS_REQUIRE_INFISICAL === '1' && !process.env.VHS_INFISICAL_CLIENT_ID) {
    throw new Error('VHS_INFISICAL_CLIENT_ID is required')
  }
  const loadedKeys = await loadInfisicalSecrets()
  if (process.env.VHS_INFISICAL_CLIENT_ID) {
    process.env[infisicalLoadedKeysEnv] = JSON.stringify(loadedKeys)
  }
}
