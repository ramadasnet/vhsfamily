import {afterAll, beforeAll, expect, spyOn, test} from "bun:test"
import * as tables from "../../server/db/schema"

// Nitro auto-imports these globals in the server bundle; stub them for the modules under test.
const globals = globalThis as Record<string, unknown>
const account = {id: "acc", accessToken: "access-token", refreshToken: "refresh-token", accessTokenExpiresAt: new Date(Date.now() + 3_600_000)}
const chain = {select: () => chain, from: () => chain, where: () => chain, limit: async () => [account]}
let pickerResponse: unknown = {}
const stubbedGlobals: Record<string, unknown> = {
    tables,
    db: chain,
    now: () => new Date(),
    createError: (input: {statusCode: number; statusMessage: string}) => Object.assign(new Error(input.statusMessage), input),
    publicRuntimeConfig: () => ({session: {password: "p".repeat(32)}, googlePhotos: {}, oauth: {google: {}}}),
    $fetch: async () => {
        if (pickerResponse instanceof Error) throw pickerResponse
        return pickerResponse
    }
}
const previousGlobals = new Map<string, {existed: boolean; value: unknown}>()

beforeAll(() => {
    for (const [key, value] of Object.entries(stubbedGlobals)) {
        previousGlobals.set(key, {existed: Object.hasOwn(globals, key), value: globals[key]})
        globals[key] = value
    }
})

afterAll(() => {
    for (const [key, prev] of previousGlobals) {
        if (prev.existed) globals[key] = prev.value
        else delete globals[key]
    }
    previousGlobals.clear()
})

const {googlePhotosProvider} = await import("../../server/utils/imports/google-photos")
const {sealData, unsealData} = await import("../../server/utils/seal")

// Shape returned by GET https://photospicker.googleapis.com/v1/mediaItems.
const pickedVideo = {
    id: "AF1QipN-video",
    createTime: "2024-07-14T18:22:31Z",
    type: "VIDEO",
    mediaFile: {
        baseUrl: "https://lh3.googleusercontent.com/ppa/abc",
        mimeType: "video/mp4",
        filename: "PXL_20240714_182231.mp4",
        mediaFileMetadata: {width: 1920, height: 1080, cameraMake: "Google", videoMetadata: {fps: 30, processingStatus: "READY"}}
    }
}

test("picked Google Photos videos and photos can be sealed into an import ref and read back", async () => {
    pickerResponse = {mediaItems: [pickedVideo, {...pickedVideo, id: "photo", type: "PHOTO"}]}
    const items = await googlePhotosProvider.listSelectedItems("user", "session")
    expect(items).toHaveLength(2)
    expect(items[0]!.createdAt).toBeInstanceOf(Date)
    expect(items[0]!.mediaType).toBe("video")
    expect(items[0]!.mediaUrl).toBe("https://lh3.googleusercontent.com/ppa/abc=dv")
    expect(items[1]!.mediaType).toBe("photo")
    expect(items[1]!.mediaUrl).toBe("https://lh3.googleusercontent.com/ppa/abc=d")

    const ref = await sealData({providerId: "google_photos", item: items[0]})
    const payload = await unsealData<{providerId: string; item: {id: string; createdAt: string}}>(ref)
    expect(payload.item.id).toBe("AF1QipN-video")
    expect(payload.item.createdAt).toBe("2024-07-14T18:22:31.000Z")
})

test("a disabled Picker API becomes a readable error and logs the upstream reason", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {})
    pickerResponse = Object.assign(new Error("403"), {
        status: 403,
        data: {error: {code: 403, status: "PERMISSION_DENIED", message: "Photos Picker API has not been used in project 1 before or it is disabled.", details: [{reason: "SERVICE_DISABLED"}]}}
    })
    try {
        await expect(googlePhotosProvider.createSession("user")).rejects.toMatchObject({statusCode: 503, data: {code: "provider_disabled"}})
        expect(String(log.mock.calls[0]?.[0])).toContain("403 SERVICE_DISABLED")
        expect(String(log.mock.calls[0]?.[0])).not.toContain("access-token")
    } finally {
        log.mockRestore()
    }
})

test("an expired Google grant asks the user to reconnect", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {})
    pickerResponse = Object.assign(new Error("401"), {status: 401, data: {error: {code: 401, status: "UNAUTHENTICATED"}}})
    try {
        await expect(googlePhotosProvider.getSession("user", "session")).rejects.toMatchObject({statusCode: 412, data: {code: "not_connected"}})
    } finally {
        log.mockRestore()
    }
})

test("a network error while downloading a video becomes a readable 502 and logs the failure", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {})
    const fetchSpy = spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("network error"))
    try {
        await expect(
            googlePhotosProvider.fetchMedia("user", {
                id: "AF1QipN-video",
                mediaType: "video",
                filename: "video.mp4",
                mimeType: "video/mp4",
                createdAt: null,
                durationMs: null,
                width: null,
                height: null,
                thumbnailUrl: null,
                mediaUrl: "https://lh3.googleusercontent.com/ppa/abc=dv"
            })
        ).rejects.toMatchObject({statusCode: 502, statusMessage: "Google Photos request failed (network error)"})
        expect(String(log.mock.calls[0]?.[0])).toContain("video download failed: 0")
    } finally {
        fetchSpy.mockRestore()
        log.mockRestore()
    }
})
