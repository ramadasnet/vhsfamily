// Passed to Bun with --preload so secrets are set before Nuxt reads the environment.
// The dev script also spawns a Nuxt child that runs this preload again; the loaded-keys
// marker makes that second run a no-op.
import {removeLegacyOverrides} from "../runtime-env"
import {infisicalLoadedKeysEnv, loadInfisicalSecrets} from "./utils/infisical"
import {publishRuntimeSettings} from "./utils/runtime-settings"

removeLegacyOverrides()

if (!process.env[infisicalLoadedKeysEnv]) {
  if (process.env.VHS_REQUIRE_INFISICAL === '1' && !process.env.VHS_INFISICAL_CLIENT_ID) {
    throw new Error('VHS_INFISICAL_CLIENT_ID is required')
  }
  const env = {...process.env}
  const loadedKeys = await loadInfisicalSecrets(env)
  for (const key of loadedKeys) process.env[key] = env[key]
  delete process.env.VHS_INFISICAL_CLIENT_SECRET
  process.env[infisicalLoadedKeysEnv] = JSON.stringify(loadedKeys)
}

publishRuntimeSettings()
