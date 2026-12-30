import { sql } from 'drizzle-orm'
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { CityLocation } from '~~/shared/types'

/**
 * VHS Family data model (Cloudflare D1 / SQLite).
 *
 * Column names are camelCase here and mapped to snake_case in the database
 * (see the Drizzle config in server/utils/db.ts).
 */

const timestamp = () =>
  integer({ mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`)

// ---------------------------------------------------------------------------
// Families & plans
// ---------------------------------------------------------------------------

export const families = sqliteTable('families', {
  id: text().primaryKey(),
  name: text().notNull(),
  /** 'free' | 'premium' */
  plan: text({ enum: ['free', 'premium'] }).notNull().default('free'),
  /** Reserved for the payment provider (customer / subscription reference). */
  billingCustomerId: text(),
  billingSubscriptionId: text(),
  /**
   * Deletion claim state: `null` while active, negative timestamp during billing preflight
   * (Creem cancellation pending; reset to `null` if cancellation fails), and positive timestamp
   * once destructive cleanup is claimed.
   */
  deletingAt: integer({ mode: 'timestamp_ms' }),
  createdAt: timestamp(),
  updatedAt: timestamp(),
})

export const billingStorageRuns = sqliteTable('billing_storage_runs', {
  day: text().primaryKey(),
})

// ---------------------------------------------------------------------------
// Users & auth
// ---------------------------------------------------------------------------

export const users = sqliteTable(
  'users',
  {
    id: text().primaryKey(),
    /** Optional: not all sign-ins provide a verified email address. */
    email: text(),
    name: text().notNull(),
    avatarUrl: text(),
    familyId: text()
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    /** 'owner' can manage the family (rename, invite, remove members, billing). */
    role: text({ enum: ['owner', 'member'] }).notNull().default('member'),
    /** Preferred UI language (see shared/i18n `locales`); null means "no saved preference". */
    locale: text(),
    createdAt: timestamp(),
    lastLoginAt: timestamp(),
  },
  t => [index('users_family_idx').on(t.familyId), index('users_email_idx').on(t.email)],
)

/**
 * One row per social identity linked to a user. Also stores OAuth tokens for
 * providers we call on the user's behalf (e.g. Google Photos import).
 */
export const oauthAccounts = sqliteTable(
  'oauth_accounts',
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 'google' | 'microsoft' | 'x' | 'google_photos' ... */
    provider: text().notNull(),
    providerAccountId: text().notNull(),
    accessToken: text(),
    refreshToken: text(),
    accessTokenExpiresAt: integer({ mode: 'timestamp_ms' }),
    scope: text(),
    createdAt: timestamp(),
    updatedAt: timestamp(),
  },
  t => [
    uniqueIndex('oauth_provider_account_uidx').on(t.provider, t.providerAccountId),
    index('oauth_user_idx').on(t.userId),
  ],
)

export const familyInvites = sqliteTable(
  'family_invites',
  {
    id: text().primaryKey(),
    familyId: text()
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    token: text().notNull(),
    /** Optional hint for who this invite is meant for (not enforced). */
    email: text(),
    invitedById: text()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: integer({ mode: 'timestamp_ms' }).notNull(),
    acceptedAt: integer({ mode: 'timestamp_ms' }),
    acceptedById: text().references(() => users.id, { onDelete: 'set null' }),
    /** When the invitation email was handed to the mail service; null when only the link exists. */
    emailedAt: integer({ mode: 'timestamp_ms' }),
    createdAt: timestamp(),
  },
  t => [uniqueIndex('invites_token_uidx').on(t.token), index('invites_family_idx').on(t.familyId)],
)

/**
 * Invitation emails of the last day, kept apart from the invites, users and families so that revoking
 * or deleting one doesn't reset the sending limits (see server/utils/invite-email.ts, which also removes older rows).
 */
export const inviteEmails = sqliteTable('invite_emails', {
  id: text().primaryKey(),
  userId: text().references(() => users.id, { onDelete: 'set null' }),
  familyId: text().references(() => families.id, { onDelete: 'set null' }),
  /** SHA-256 of the lowercased address. */
  recipientHash: text().notNull(),
  createdAt: timestamp(),
})

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

export const albums = sqliteTable(
  'albums',
  {
    id: text().primaryKey(),
    familyId: text()
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    description: text(),
    /** R2 key of the (AI generated) cover image. */
    coverKey: text(),
    /** 'none' | 'generating' | 'ready' | 'failed' */
    coverStatus: text({ enum: ['none', 'generating', 'ready', 'failed'] }).notNull().default('none'),
    /** Prompt used for the last cover generation (debug / regenerate). */
    coverPrompt: text(),
    /** Number of ready videos when the cover was generated; used to detect stale covers. */
    coverVideoCount: integer().notNull().default(0),
    createdById: text()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp(),
    updatedAt: timestamp(),
  },
  t => [index('albums_family_idx').on(t.familyId)],
)

export const videos = sqliteTable(
  'videos',
  {
    id: text().primaryKey(),
    familyId: text()
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    albumId: text()
      .notNull()
      .references(() => albums.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    description: text(),
    /** 'video' | 'photo': photos share this table so albums, storage and deletion treat them alike. */
    mediaType: text({ enum: ['video', 'photo'] }).notNull().default('video'),
    /** R2 key of the video (or photo) file. */
    objectKey: text().notNull(),
    /** R2 key of the poster / thumbnail image. */
    thumbnailKey: text(),
    mimeType: text().notNull().default('video/mp4'),
    sizeBytes: integer().notNull().default(0),
    durationSec: integer(),
    width: integer(),
    height: integer(),
    /** 'uploading' | 'ready' | 'failed' */
    status: text({ enum: ['uploading', 'ready', 'failed'] }).notNull().default('uploading'),
    /** 'upload' | 'google_photos' | future providers ('apple_photos', ...) */
    source: text().notNull().default('upload'),
    /** Provider specific item id, used to de-duplicate imports. */
    sourceItemId: text(),
    /** When the footage was recorded (from provider metadata or file date). */
    recordedAt: integer({ mode: 'timestamp_ms' }),
    latitude: real(),
    longitude: real(),
    locationName: text(),
    locationProvider: text({ enum: ['locationiq', 'geoapify'] }),
    locationCheckedAt: integer({ mode: 'timestamp_ms' }),
    /** In-flight multipart upload id (cleared once complete). */
    uploadId: text(),
    uploadedById: text()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp(),
    updatedAt: timestamp(),
  },
  t => [
    index('videos_family_idx').on(t.familyId),
    index('videos_album_idx').on(t.albumId),
    // One copy of each provider item per family: concurrent imports can't duplicate it (NULLs, i.e. uploads, never clash).
    uniqueIndex('videos_source_item_uidx').on(t.familyId, t.source, t.sourceItemId),
  ],
)

/** Per-user playback position, powers the "Continue watching" row. */
export const watchProgress = sqliteTable(
  'watch_progress',
  {
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    videoId: text()
      .notNull()
      .references(() => videos.id, { onDelete: 'cascade' }),
    positionSec: integer().notNull().default(0),
    durationSec: integer().notNull().default(0),
    completed: integer({ mode: 'boolean' }).notNull().default(false),
    updatedAt: timestamp(),
  },
  t => [primaryKey({ columns: [t.userId, t.videoId] })],
)

/**
 * Long-running AI jobs (album cover generation today, AI video stories later).
 * Kept generic on purpose so new job kinds only need a new `kind` value.
 */
export const aiJobs = sqliteTable(
  'ai_jobs',
  {
    id: text().primaryKey(),
    familyId: text()
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    albumId: text().references(() => albums.id, { onDelete: 'cascade' }),
    /** 'album_cover' | 'album_story' */
    kind: text({ enum: ['album_cover', 'album_story'] }).notNull(),
    status: text({ enum: ['queued', 'running', 'done', 'failed'] }).notNull().default('queued'),
    /** JSON payload (prompt, model, parameters). */
    input: text(),
    /** JSON result (e.g. produced R2 keys). */
    output: text(),
    error: text(),
    requestedById: text()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp(),
    updatedAt: timestamp(),
  },
  t => [index('ai_jobs_album_idx').on(t.albumId)],
)

/**
 * A background import from an external provider (Google Photos): one row per
 * request, with one `import_items` row per picked media item. Workers process
 * the items from a queue, so the import keeps going after the browser closes.
 */
export const geocodingState = sqliteTable('geocoding_state', {
  key: text().primaryKey(),
  name: text(),
  expiresAt: integer({ mode: 'timestamp_ms' }).notNull(),
}, t => [index('geocoding_state_expires_idx').on(t.expiresAt)])

export const importJobs = sqliteTable(
  'import_jobs',
  {
    id: text().primaryKey(),
    familyId: text()
      .notNull()
      .references(() => families.id, { onDelete: 'cascade' }),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text().notNull(),
    /** Provider picking session, used to refresh expiring media URLs. */
    sessionId: text().notNull(),
    fallbackCity: text({ mode: 'json' }).$type<CityLocation>(),
    albumId: text()
      .notNull()
      .references(() => albums.id, { onDelete: 'cascade' }),
    /** Set once every item finished; the provider session is then released unless an item failed (retries need it). */
    finishedAt: integer({ mode: 'timestamp_ms' }),
    createdAt: timestamp(),
    updatedAt: timestamp(),
  },
  t => [index('import_jobs_family_idx').on(t.familyId)],
)

export const importItems = sqliteTable(
  'import_items',
  {
    id: text().primaryKey(),
    jobId: text()
      .notNull()
      .references(() => importJobs.id, { onDelete: 'cascade' }),
    /** Provider item id. */
    sourceItemId: text().notNull(),
    mediaType: text({ enum: ['video', 'photo'] }).notNull(),
    filename: text().notNull(),
    /** JSON `ImportableItem` (includes the provider's temporary media URLs). */
    item: text().notNull(),
    /** When `item` was listed; provider media URLs expire after about an hour. */
    listedAt: integer({ mode: 'timestamp_ms' }).notNull(),
    status: text({ enum: ['queued', 'running', 'done', 'skipped', 'failed'] }).notNull().default('queued'),
    attempts: integer().notNull().default(0),
    /** A running item whose lease passed is considered abandoned and is resumed. */
    leaseUntil: integer({ mode: 'timestamp_ms' }),
    error: text(),
    videoId: text(),
    createdAt: timestamp(),
    updatedAt: timestamp(),
  },
  t => [index('import_items_job_idx').on(t.jobId), index('import_items_status_idx').on(t.status, t.updatedAt)],
)

/** Desktop-app login codes already exchanged for a bearer token (single-use). */
export const redeemedAppCodes = sqliteTable('redeemed_app_codes', {
  /** The sealed code itself — encrypted/signed, safe to store. */
  code: text().primaryKey(),
  /** When the sealed code would have expired; rows past this can be purged. */
  expiresAt: integer({ mode: 'timestamp_ms' }).notNull(),
  createdAt: timestamp(),
})

export type Family = typeof families.$inferSelect
export type User = typeof users.$inferSelect
export type OAuthAccount = typeof oauthAccounts.$inferSelect
export type FamilyInvite = typeof familyInvites.$inferSelect
export type Album = typeof albums.$inferSelect
export type Video = typeof videos.$inferSelect
export type WatchProgress = typeof watchProgress.$inferSelect
export type AiJob = typeof aiJobs.$inferSelect
export type ImportJob = typeof importJobs.$inferSelect
export type ImportItem = typeof importItems.$inferSelect
