import {removeLegacyOverrides} from "../runtime-env"
import {publishRuntimeSettings} from "./utils/runtime-settings"
import {loadStartupSecrets} from "./utils/settings"

removeLegacyOverrides()
await loadStartupSecrets()
delete process.env.VHS_infisical_clientSecret
publishRuntimeSettings()
