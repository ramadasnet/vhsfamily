import {createBlobStorage} from "@nuxthub/core/blob"
import {createDriver as createFsDriver} from "@nuxthub/core/blob/drivers/fs"
import {createDriver as createS3Driver} from "@nuxthub/core/blob/drivers/s3"
import {r2Connection} from "./cloudflare"
import {createR2Reader} from "./r2-s3"

const r2 = import.meta.dev ? null : r2Connection()
if (!import.meta.dev && !r2) throw new Error("Configure VHS_CLOUDFLARE_ACCOUNT_ID and a matching R2 token and token ID")

export const blob = createBlobStorage(r2 ? createS3Driver(r2) : createFsDriver({dir: ".data/blob"}))

export const readR2Object = r2 ? createR2Reader(r2) : null
