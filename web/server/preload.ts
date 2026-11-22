// Passed to Bun with --preload by the dev commands, so secrets are set before
// Nuxt and the dev script read the environment. The dev script also spawns the
// Nuxt dev server as a child that runs this preload again; the loaded-keys
// marker makes that second run a no-op.
import { infisicalLoadedKeysEnv, loadInfisicalSecrets } from './utils/infisical'

if (!process.env[infisicalLoadedKeysEnv]) {
  const loadedKeys = await loadInfisicalSecrets()
  if (process.env.VHS_INFISICAL_CLIENT_ID) {
    process.env[infisicalLoadedKeysEnv] = JSON.stringify(loadedKeys)
  }
}
