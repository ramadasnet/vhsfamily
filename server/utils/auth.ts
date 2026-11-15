import type {H3Event} from "h3"
import {and, count, eq, gt, isNull, ne, sum} from "drizzle-orm"
import type {Family, User} from "../db/schema"
import type {AuthProvider, Plan, PlanUsage, SessionUser} from "~~/shared/types"

export interface AuthContext {
    user: User
    family: Family
}

const PENDING_INVITE_COOKIE = "vhs_pending_invite"

/**
 * Loads the current user + family from the database. Throws 401 when there
 * is no session or the user no longer exists.
 */
export async function requireUser(event: H3Event): Promise<AuthContext> {
    if (event.context.auth) return event.context.auth as AuthContext

    const session = await requireUserSession(event)
    const [row] = await db.select({user: tables.users, family: tables.families}).from(tables.users).innerJoin(tables.families, eq(tables.families.id, tables.users.familyId)).where(eq(tables.users.id, session.user.id)).limit(1)

    if (!row) {
        await clearUserSession(event)
        throw createError({statusCode: 401, statusMessage: "Session expired"})
    }

    event.context.auth = row
    return row
}

export async function requireOwner(event: H3Event): Promise<AuthContext> {
    const ctx = await requireUser(event)
    if (ctx.user.role !== "owner") {
        throw createError({statusCode: 403, statusMessage: "Only the family owner can do this"})
    }
    return ctx
}

export function toSessionUser(user: User): SessionUser {
    return {
        id: user.id,
        name: user.name,
        email: user.email ?? null,
        avatarUrl: user.avatarUrl ?? null,
        familyId: user.familyId,
        role: user.role
    }
}

export interface ProviderProfile {
    /** Login providers, plus import-only providers such as 'google_photos'. */
    provider: AuthProvider | (string & {})
    providerAccountId: string
    email: string | null
    name: string
    avatarUrl: string | null
    accessToken?: string | null
    refreshToken?: string | null
    expiresIn?: number | null
    scope?: string | null
}

/**
 * Central sign-in logic shared by all social providers:
 *  1. Find the linked oauth account → existing user.
 *  2. Otherwise match by verified e-mail → link the new provider to that user.
 *  3. Otherwise create a new user. If the visitor followed an invite link they
 *     join that family, else a brand-new family is created for them.
 */
export async function signInWithProvider(event: H3Event, profile: ProviderProfile): Promise<User> {
    const pendingToken = getCookie(event, PENDING_INVITE_COOKIE) || null
    let user: User | undefined

    const [linked] = await db
        .select({user: tables.users})
        .from(tables.oauthAccounts)
        .innerJoin(tables.users, eq(tables.users.id, tables.oauthAccounts.userId))
        .where(and(eq(tables.oauthAccounts.provider, profile.provider), eq(tables.oauthAccounts.providerAccountId, profile.providerAccountId)))
        .limit(1)
    user = linked?.user

    if (!user && profile.email) {
        const [byEmail] = await db.select().from(tables.users).where(eq(tables.users.email, profile.email.toLowerCase())).limit(1)
        user = byEmail
    }

    if (!user) {
        user = await createUserWithFamily(profile, pendingToken)
    } else {
        await db
            .update(tables.users)
            .set({
                lastLoginAt: now(),
                avatarUrl: user.avatarUrl ?? profile.avatarUrl ?? null,
                email: user.email ?? profile.email?.toLowerCase() ?? null
            })
            .where(eq(tables.users.id, user.id))
    }

    await upsertOAuthAccount(user.id, profile)

    if (pendingToken) {
        deleteCookie(event, PENDING_INVITE_COOKIE)
    }

    const [fresh] = await db.select().from(tables.users).where(eq(tables.users.id, user.id)).limit(1)
    user = fresh ?? user

    await setUserSession(event, {
        user: toSessionUser(user),
        loggedInAt: Date.now()
    })

    return user
}

async function createUserWithFamily(profile: ProviderProfile, inviteToken: string | null): Promise<User> {
    const userId = newId()
    const invite = inviteToken ? await findValidInvite(inviteToken) : null

    let familyId: string
    let role: "owner" | "member"

    if (invite) {
        familyId = invite.familyId
        role = "member"
    } else {
        familyId = newId()
        role = "owner"
        await db.insert(tables.families).values({
            id: familyId,
            name: defaultFamilyName(profile.name),
            plan: "free"
        })
    }

    await db.insert(tables.users).values({
        id: userId,
        email: profile.email?.toLowerCase() ?? null,
        name: profile.name,
        avatarUrl: profile.avatarUrl,
        familyId,
        role,
        lastLoginAt: now()
    })

    if (invite) {
        await db.update(tables.familyInvites).set({acceptedAt: now(), acceptedById: userId}).where(eq(tables.familyInvites.id, invite.id))
    }

    const [user] = await db.select().from(tables.users).where(eq(tables.users.id, userId)).limit(1)
    return user!
}

export async function upsertOAuthAccount(userId: string, profile: ProviderProfile) {
    const expiresAt = profile.expiresIn ? new Date(Date.now() + profile.expiresIn * 1000) : null
    const values = {
        id: newId(),
        userId,
        provider: profile.provider,
        providerAccountId: profile.providerAccountId,
        accessToken: profile.accessToken ?? null,
        refreshToken: profile.refreshToken ?? null,
        accessTokenExpiresAt: expiresAt,
        scope: profile.scope ?? null,
        updatedAt: now()
    }
    await db
        .insert(tables.oauthAccounts)
        .values(values)
        .onConflictDoUpdate({
            target: [tables.oauthAccounts.provider, tables.oauthAccounts.providerAccountId],
            set: {
                userId,
                accessToken: values.accessToken,
                // Keep a previously stored refresh token if the provider didn't send a new one.
                ...(values.refreshToken ? {refreshToken: values.refreshToken} : {}),
                accessTokenExpiresAt: values.accessTokenExpiresAt,
                ...(values.scope ? {scope: values.scope} : {}),
                updatedAt: values.updatedAt
            }
        })
}

export async function findValidInvite(token: string) {
    const [invite] = await db
        .select()
        .from(tables.familyInvites)
        .where(and(eq(tables.familyInvites.token, token), isNull(tables.familyInvites.acceptedAt), gt(tables.familyInvites.expiresAt, now())))
        .limit(1)
    return invite ?? null
}

export function defaultFamilyName(fullName: string): string {
    const first = fullName.trim().split(/\s+/)[0] || "Our"
    return /s$/i.test(first) ? `${first}' Family` : `${first}'s Family`
}

export function rememberPendingInvite(event: H3Event, token: string) {
    setCookie(event, PENDING_INVITE_COOKIE, token, {
        httpOnly: true,
        sameSite: "lax",
        secure: !import.meta.dev,
        path: "/",
        maxAge: 60 * 60 // 1 hour: enough for the OAuth round-trip
    })
}

/** Plan usage: album/video counts, stored bytes and AI creations used. */
export async function familyUsage(familyId: string, plan: Plan): Promise<PlanUsage> {
    const [[albumRow], [videoRow], aiCreations] = await Promise.all([
        db.select({n: count()}).from(tables.albums).where(eq(tables.albums.familyId, familyId)),
        db
            .select({n: count(), bytes: sum(tables.videos.sizeBytes)})
            .from(tables.videos)
            .where(and(eq(tables.videos.familyId, familyId), ne(tables.videos.status, "failed"))),
        countAiCreations({id: familyId, plan})
    ])
    return {
        albums: albumRow?.n ?? 0,
        videos: videoRow?.n ?? 0,
        storageBytes: Number(videoRow?.bytes ?? 0),
        aiCreations
    }
}
