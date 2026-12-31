import {and, asc, eq, isNull, notExists, or, sql, type SQL} from "drizzle-orm"
import type {AnySQLiteColumn} from "drizzle-orm/sqlite-core"
import {z} from "zod"
import {musicUploads as uploads, users, type Family, type MusicUpload, type User} from "../../db/schema"
import type {HighlightMusic, MusicResponse, MusicUploadDTO} from "~~/shared/types"
import {cloudSettings, refuse, requireCloud} from "./access"
import {AUDIO_TYPES, readAudio} from "./audio"
import {highlightSettings} from "./settings"
import {HIGHLIGHT_TRACKS} from "./tracks"

/** Music for films: the app's own tracks, and those members upload for themselves. */

const MB = 1024 * 1024
/** Whatever the settings say, a Worker holds the whole file in memory while it is checked. */
const MOST_BYTES = 50 * MB

export const musicUploadQuery = z.object({
    /** Shown in the list: the file's name, or what the member calls it. */
    title: z.string().transform((text) => text.replace(/\p{Cc}+/gu, " ").replace(/\.(mp3|m4a|wav|flac)$/i, "").trim().slice(0, 120)).pipe(z.string().min(1)),
    /** The member confirms that they may use this music in a film they may share. */
    rights: z.literal("true")
})

const owned = ({userId, familyId}: {userId: string; familyId: string}) => and(eq(uploads.userId, userId), eq(uploads.familyId, familyId))
const fileUrl = (kind: HighlightMusic["kind"], id: string) => `/api/music/${kind}/${id}/file`
const limits = () => {
    const music = highlightSettings()?.music
    return {maxBytes: Math.min((music?.megabytes ?? 0) * MB, MOST_BYTES), minSeconds: music?.seconds.min ?? 0, maxSeconds: music?.seconds.max ?? 0, maxFiles: music?.files ?? 0}
}

/** The storage key of a piece of music, or null when it doesn't exist (any more) or isn't this member's. */
export async function highlightMusicKey({kind, id}: HighlightMusic, {userId, familyId}: {userId: string | null; familyId: string}): Promise<string | null> {
    if (kind === "track") return HIGHLIGHT_TRACKS.some((track) => track.id === id) ? mediaKeys.track(id) : null
    if (!userId) return null
    const [upload] = await db.select({key: uploads.objectKey}).from(uploads).where(and(eq(uploads.id, id), owned({userId, familyId}))).limit(1)
    return upload?.key ?? null
}

/** Bytes of uploaded music, which count as the family's storage like its photos and videos. */
export const musicBytes = (familyId?: AnySQLiteColumn | string) =>
    sql<number>`(select coalesce(sum(${uploads.sizeBytes}), 0) from ${uploads}${familyId === undefined ? sql`` : sql` where ${uploads.familyId} = ${familyId}`})`

const toUploadDTO = (upload: MusicUpload): MusicUploadDTO => ({
    kind: "upload", id: upload.id, title: upload.title, seconds: Math.round(upload.seconds), url: fileUrl("upload", upload.id), sizeBytes: upload.sizeBytes, createdAt: upload.createdAt.getTime()
})

/** Everything this member can choose from. The app's tracks are there for everyone, also for films made on a phone. */
export async function listMusic(user: Pick<User, "id">, family: Family): Promise<MusicResponse> {
    const mine = await db.select().from(uploads).where(owned({userId: user.id, familyId: family.id})).orderBy(asc(uploads.createdAt), asc(uploads.id))
    return {
        tracks: HIGHLIGHT_TRACKS.map(({proof: _, ...track}) => ({kind: "track", ...track, url: fileUrl("track", track.id)})),
        uploads: mine.map(toUploadDTO),
        upload: {available: !!cloudSettings() && effectivePlan(family.plan) === "premium", types: Object.values(AUDIO_TYPES), ...limits()}
    }
}

/** Refuses an upload that can't succeed before its body is read. Returns the size to read. */
export async function requireMusicRoom(user: Pick<User, "id">, family: Family, declaredBytes: number): Promise<number> {
    requireCloud(family)
    const {maxBytes, maxFiles} = limits()
    if (!Number.isSafeInteger(declaredBytes) || declaredBytes <= 0) throw refuse(411, "music_unreadable", "The size of this file is missing")
    if (declaredBytes > maxBytes) throw refuse(413, "music_too_large", `Music files can be up to ${Math.floor(maxBytes / MB)} MB`)
    const mine = await db.select({id: uploads.id}).from(uploads).where(owned({userId: user.id, familyId: family.id}))
    if (mine.length >= maxFiles) throw refuse(409, "music_limit", `You can keep up to ${maxFiles} tracks. Delete one first.`)
    return declaredBytes
}

/** Checks what the file really is and keeps it for this member. */
export async function saveMusic(user: Pick<User, "id">, family: Family, title: string, bytes: Uint8Array): Promise<MusicUploadDTO> {
    const audio = readAudio(bytes)
    if (!audio) throw refuse(415, "music_unreadable", "This isn't a music file we can use. Choose an MP3, M4A, WAV or FLAC file without copy protection.")
    const {minSeconds, maxSeconds, maxFiles} = limits()
    if (audio.seconds < minSeconds || audio.seconds > maxSeconds) throw refuse(422, "music_length", `Music has to be between ${minSeconds} seconds and ${Math.floor(maxSeconds / 60)} minutes long`)

    const id = newId()
    const objectKey = mediaKeys.music(family.id, id, audio.type)
    // The row comes first, so a file never exists without one. Counted in the same statement, so parallel uploads can't pass
    // the limit. Same order as the columns in the schema.
    const [saved] = await db.insert(uploads).select(sql`
        select ${id}, ${family.id}, ${user.id}, ${title}, ${objectKey}, ${bytes.length}, ${audio.seconds}, ${Date.now()}
        where (select count(*) from ${uploads} where user_id = ${user.id} and family_id = ${family.id}) < ${maxFiles}
    `).returning()
    if (!saved) throw refuse(409, "music_limit", `You can keep up to ${maxFiles} tracks. Delete one first.`)
    try {
        await blob.put(objectKey, bytes, {contentType: AUDIO_TYPES[audio.type]})
        await ensureFamilyWritable(family.id)
        return toUploadDTO(saved)
    } catch (error) {
        // Nobody's from now on: the sweep tries again when the file can't be deleted right away. By its key, because the
        // row is already gone when the family was deleted meanwhile.
        try {
            await db.update(uploads).set({userId: null}).where(eq(uploads.id, id))
            await blob.del(objectKey)
            await db.delete(uploads).where(eq(uploads.id, id))
        } catch {
            console.warn("[music] a refused upload is left to the sweep")
        }
        throw error
    }
}

/** Deletes files first: when that fails the rows stay, so it can be tried again. A film that still wants one goes on without music. */
async function removeMusic(where: SQL | undefined): Promise<number> {
    const found = await db.select({id: uploads.id, key: uploads.objectKey}).from(uploads).where(where).limit(500)
    if (!found.length) return 0
    await blob.del(found.map((upload) => upload.key))
    await db.delete(uploads).where(sql`${uploads.id} in (select value from json_each(${JSON.stringify(found.map((upload) => upload.id))}))`)
    return found.length
}

export async function deleteMusic(user: Pick<User, "id">, family: Pick<Family, "id">, id: string): Promise<void> {
    if (!await removeMusic(and(eq(uploads.id, id), owned({userId: user.id, familyId: family.id})))) throw createError({statusCode: 404, statusMessage: "Music not found"})
}

/** Removes music nobody can reach any more: the account is gone, or its owner left the family. */
export const discardOrphanMusic = () => removeMusic(or(isNull(uploads.userId),
    notExists(db.select({id: users.id}).from(users).where(and(eq(users.id, uploads.userId), eq(users.familyId, uploads.familyId))))))
