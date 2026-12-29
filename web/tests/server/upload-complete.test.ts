import {afterAll, beforeAll, beforeEach, expect, test} from "bun:test"
import {createError, defineEventHandler, readValidatedBody, type H3Event} from "h3"
import * as tables from "../../server/db/schema"
import {mediaLocationValues} from "../../server/utils/geocoding"

type Coordinates = {latitude?: number; longitude?: number; recordedAt?: Date}

const globals = globalThis as Record<string, unknown>
const city = {name: "Porto, Portugal", latitude: 41.15, longitude: -8.61, provider: "geoapify"}
let extracted: Coordinates = {}
let saved: Record<string, unknown> | undefined
let lookups = 0
const stubs = {
    tables, createError, defineEventHandler, mediaLocationValues,
    readValidatedBody: (event: H3Event, validate: Parameters<typeof readValidatedBody>[1]) => readValidatedBody(
        {...event, method: "POST", node: {req: {headers: {"content-type": "application/json"}, body: event.context.body}}} as H3Event,
        validate,
    ),
    requireUser: async () => ({user: {id: "owner", locale: "en"}, family: {id: "shared"}}),
    requireVideoRow: async () => ({id: "photo", albumId: "album", status: "uploading", uploadId: "mpu", objectKey: "source.heic", mimeType: "image/heic", source: "apple_photos", recordedAt: null}),
    readFallbackCity: async (token?: string) => token ? city : null,
    readStoredMediaMetadata: async () => extracted,
    ensureFamilyWritable: async () => {},
    touchAlbum: async () => {},
    backfillMediaCities: async () => { lookups++ },
    getVideo: async () => ({id: "photo"}),
    now: () => new Date(),
    blob: {resumeMultipartUpload: async () => ({complete: async () => ({size: 10, contentType: "image/heic"})})},
    db: {update: () => ({set: (values: Record<string, unknown>) => ({where: async () => { saved = values }})})},
}
const originals = Object.getOwnPropertyDescriptors(globalThis) as Record<string, PropertyDescriptor>
let complete: typeof import("../../server/api/upload/complete.post").default

beforeAll(async () => {
    Object.assign(globals, stubs)
    complete = (await import("../../server/api/upload/complete.post")).default
})
afterAll(() => {
    for (const key of Object.keys(stubs)) {
        if (originals[key]) Object.defineProperty(globals, key, originals[key])
        else delete globals[key]
    }
})
beforeEach(() => {
    extracted = {}
    saved = undefined
    lookups = 0
})

const send = (body: object = {}) => complete({
    context: {body: {videoId: "photo", parts: [{partNumber: 1, etag: "tag"}], ...body}},
    waitUntil: () => {},
} as unknown as H3Event)

test("uses the client's coordinates when the file has none", async () => {
    const recordedAt = new Date("2026-10-12T10:00:00Z")
    extracted = {recordedAt}
    await send({location: {latitude: -33.9, longitude: 18.5}, fallbackCity: "token"})
    expect(saved).toMatchObject({status: "ready", latitude: -33.9, longitude: 18.5, locationName: null, recordedAt})
    expect(lookups).toBe(1)
})

test("keeps the coordinates found in the file", async () => {
    extracted = {latitude: 0, longitude: 18.5}
    await send({location: {latitude: 10, longitude: 20}})
    expect(saved).toMatchObject({latitude: 0, longitude: 18.5})
})

test("older clients without a location keep working", async () => {
    await send()
    expect(saved).toMatchObject({status: "ready", latitude: null, longitude: null})
    await send({fallbackCity: "token"})
    expect(saved).toMatchObject({latitude: city.latitude, longitude: city.longitude, locationName: city.name})
    expect(lookups).toBe(0)
})

test.each([
    {latitude: 90.1, longitude: 0},
    {latitude: 0, longitude: -180.1},
    {latitude: 1},
    {longitude: 1},
    {latitude: null, longitude: 1},
    {latitude: "1", longitude: 1},
    {latitude: Number.NaN, longitude: 1},
    {latitude: 1, longitude: Number.POSITIVE_INFINITY},
])("rejects the invalid location %p before finishing the upload", async (location) => {
    await expect(send({location})).rejects.toMatchObject({statusCode: 400})
    expect(saved).toBeUndefined()
})
