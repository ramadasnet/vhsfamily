import {removeLegacyOverrides} from "../runtime-env"
import {publishRuntimeSettings} from "./utils/runtime-settings"
import {loadStartupSecrets} from "./utils/settings"

removeLegacyOverrides()
await loadStartupSecrets()
delete process.env.SMU_INFISICAL_CLIENT_SECRET
publishRuntimeSettings()
