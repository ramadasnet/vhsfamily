import {cp, mkdtemp, rm} from "node:fs/promises"
import {tmpdir} from "node:os"
import {join, resolve} from "node:path"
import {HIGHLIGHT_TRACKS} from "../server/utils/highlights/tracks"

/**
 * Puts the app's own music where films and previews read it: `music/<id>.mp3` in the media bucket.
 * `--remote` writes to the bucket on Cloudflare, `--local` to the Worker preview's, and without either to `bun run dev`'s storage.
 */
const source = resolve(import.meta.dir, "../../highlights/music")
const target = process.argv.find((arg) => arg === "--remote" || arg === "--local")

if (target) {
    const directory = await mkdtemp(join(tmpdir(), "vhs-music-"))
    try {
        const list = join(directory, "list.json")
        await Bun.write(list, JSON.stringify(HIGHLIGHT_TRACKS.map(({id}) => ({key: `music/${id}.mp3`, file: join(source, `${id}.mp3`)}))))
        const bucket = process.env.CLOUDFLARE_R2_BUCKET || "vhsfamily-media"
        const options = process.argv.slice(2).filter((arg) => arg !== target)
        const wrangler = Bun.spawn(["bunx", "--no-install", "wrangler", "r2", "bulk", "put", bucket, "--filename", list, "--content-type", "audio/mpeg", target, ...options], {
            stdin: "inherit",
            stdout: "inherit",
            stderr: "inherit"
        })
        process.exitCode = await wrangler.exited
    } finally {
        await rm(directory, {recursive: true, force: true})
    }
} else {
    for (const {id} of HIGHLIGHT_TRACKS) await cp(join(source, `${id}.mp3`), resolve(import.meta.dir, `../.data/blob/music/${id}.mp3`))
}
