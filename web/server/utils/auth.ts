import type {H3Event} from "h3"
import {and, count, eq, gt, isNull, ne, sql, sum} from "drizzle-orm"
import type {Family, User} from "../db/schema"
import type {AuthProvider, Plan, PlanUsage, SessionUser} from "~~/shared/types"

export interface AuthContext {
    user: User
    family: Family
}

const PENDING_INVITE_COOKIE = "vhs_invite_sign_in"
const APP_LOGIN_COOKIE = "vhs_app_login"
export const APP_STATE_COOKIE = "vhs_app_state"
const APP_CODE_KIND = "vhs-app-code"
const APP_TOKEN_KIND = "vhs-app-token"
const APP_CODE_TTL = 2 * 60 * 1000
const APP_TOKEN_TTL = 180 * 24 * 60 * 60 * 1000

/**
 * Loads the current user + family from the database. Accepts the regular
 * session cookie or an `Authorization: Bearer <app-token>` header issued
 * to the desktop ripper app. Throws 401 when neither is valid.
 */
export async function requireUser(event: H3Event): Promise<AuthContext> {
    if (event.context.auth) return event.context.auth as AuthContext

    const authHeader = getRequestHeader(event, "authorization")
    let userId: string
    if (authHeader) {
        userId = await appTokenUserId(authHeader)
    } else {
        const session = await requireUserSession(event)
        userId = session.user.id
    }

    const [row] = await db.select({user: tables.users, family: tables.families}).from(tables.users).innerJoin(tables.families, eq(tables.families.id, tables.users.familyId)).where(eq(tables.users.id, userId)).limit(1)

    if (!row) {
        if (!authHeader) await clearUserSession(event)
        throw createError({statusCode: 401, statusMessage: "Session expired"})
    }

    event.context.auth = row
    return row
}

/** Validates a bearer app token and returns the user id it was issued to. */
async function appTokenUserId(header: string): Promise<string> {
    if (!header.startsWith("Bearer ")) {
        throw createError({statusCode: 401, statusMessage: "Unsupported authorization header"})
    }
    const payload = await unsealData<{k: string; uid: string}>(header.slice(7)).catch(() => null)
    if (payload?.k !== APP_TOKEN_KIND) {
        throw createError({statusCode: 401, statusMessage: "Invalid or expired app token"})
    }
    return payload.uid
}

// ---------------------------------------------------------------------------
// Native app sign-in (VHS Ripper and future desktop clients)
// ---------------------------------------------------------------------------

/** Marks the in-progress OAuth round-trip as initiated by the desktop app. */
export function beginAppLogin(event: H3Event) {
    setCookie(event, APP_LOGIN_COOKIE, "1", {
        ...loginFlowCookieOptions(event),
        maxAge: 15 * 60
    })
}

/** Where to send the browser after a successful provider sign-in. */
export function postSignInRedirect(event: H3Event): string {
    const redirect = consumeLoginRedirect(event)
    if (getCookie(event, APP_LOGIN_COOKIE)) {
        deleteCookie(event, APP_LOGIN_COOKIE, {path: "/"})
        return "/auth/app/done"
    }
    return redirect ?? "/browse"
}

/** One-time code delivered to the app via the vhsfamily:// deep link. */
export function issueAppCode(userId: string): Promise<string> {
    return sealData({k: APP_CODE_KIND, uid: userId}, APP_CODE_TTL)
}

/** Exchanges an app code for the user id it belongs to (throws on bad/expired). */
export async function exchangeAppCode(code: string): Promise<string> {
    const payload = await unsealData<{k: string; uid: string}>(code)
    if (payload.k !== APP_CODE_KIND) {
        throw createError({statusCode: 400, statusMessage: "Invalid login code"})
    }
    return payload.uid
}

/** Long-lived stateless token used by the app as a Bearer credential. */
export function issueAppToken(userId: string): Promise<string> {
    return sealData({k: APP_TOKEN_KIND, uid: userId}, APP_TOKEN_TTL)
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
        role: user.role,
        locale: user.locale ?? null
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
    const user = await resolveProviderUser(profile, pendingToken)

    if (pendingToken) deleteCookie(event, PENDING_INVITE_COOKIE)
    await setUserSession(event, {
        user: toSessionUser(user),
        loggedInAt: Date.now()
    })
    return user
}

/** Finds, links or creates a provider user without setting cookies or a session. */
export async function resolveProviderUser(profile: ProviderProfile, pendingToken: string | null = null): Promise<User> {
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

    const [fresh] = await db.select().from(tables.users).where(eq(tables.users.id, user.id)).limit(1)
    user = fresh ?? user
    return user
}

async function createUserWithFamily(profile: ProviderProfile, inviteToken: string | null): Promise<User> {
    const userId = newId()
    const invite = inviteToken ? await findValidInvite(inviteToken) : null

    const values = {
        id: userId,
        email: profile.email?.toLowerCase() ?? null,
        name: profile.name,
        avatarUrl: profile.avatarUrl,
        lastLoginAt: now()
    }

    let joined = false
    if (invite) {
        const users = tables.users
        const rows = await db.values(sql`
            insert into ${users} (id, email, name, avatar_url, last_login_at, family_id, role)
            select ${values.id}, ${values.email}, ${values.name}, ${values.avatarUrl}, ${values.lastLoginAt.getTime()}, ${invite.familyId}, 'member'
            where ${familyActive(invite.familyId)}
            returning id
        `)
        joined = rows.length > 0
    }

    if (joined) {
        await db.update(tables.familyInvites).set({acceptedAt: now(), acceptedById: userId}).where(eq(tables.familyInvites.id, invite!.id))
    } else {
        const familyId = newId()
        await db.insert(tables.families).values({
            id: familyId,
            name: defaultFamilyName(profile.name),
            plan: "free"
        })
        await db.insert(tables.users).values({...values, familyId, role: "owner"})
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
        ...loginFlowCookieOptions(event),
        maxAge: 60 * 60 // 1 hour: enough for the OAuth round-trip
    })
}

/** Plan usage: album/video counts, stored bytes (videos, photos and uploaded music) and AI creations used. */
export async function familyUsage(familyId: string, plan: Plan): Promise<PlanUsage> {
    const [[albumRow], [videoRow], aiCreations] = await Promise.all([
        db.select({n: count()}).from(tables.albums).where(eq(tables.albums.familyId, familyId)),
        db
            .select({n: sql<number>`coalesce(sum(case when ${tables.videos.mediaType} = 'video' then 1 else 0 end), 0)`, bytes: sum(tables.videos.sizeBytes), music: musicBytes(familyId)})
            .from(tables.videos)
            .where(and(eq(tables.videos.familyId, familyId), ne(tables.videos.status, "failed"))),
        countAiCreations({id: familyId, plan})
    ])
    return {
        albums: albumRow?.n ?? 0,
        videos: Number(videoRow?.n ?? 0),
        storageBytes: Number(videoRow?.bytes ?? 0) + Number(videoRow?.music ?? 0),
        aiCreations
    }
}
