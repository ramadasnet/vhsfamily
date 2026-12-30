import type {FamilyMemberDTO, FamilyRole, Plan, PlanLimits, PlanUsage} from "./index"

export interface AdminPage<T> {
    items: T[]
    total: number
    page: number
    pageSize: number
}

export interface AdminMe {
    email: string | null
    name: string
}

export interface AdminMutationResult {
    ok: boolean
}

export interface AdminFamily {
    id: string
    name: string
    plan: Plan
    effectivePlan: Plan
    billingCustomerId: string | null
    billingSubscriptionId: string | null
    createdAt: number
    memberCount: number
    videoCount: number
    storageBytes: number
}

export interface AdminUser extends FamilyMemberDTO {
    familyId: string
    familyName: string
    role: FamilyRole
    providers: string[]
    lastLoginAt: number
    isAdmin: boolean
}

export interface AdminFamilyDetail {
    family: AdminFamily
    members: (FamilyMemberDTO & {lastLoginAt: number})[]
    usage: PlanUsage
    limits: PlanLimits
    albumsCount: number
    pendingInvites: {id: string; email: string | null; invitedById: string; expiresAt: number; createdAt: number}[]
    creditBalance: number | null
}

export interface AdminUserDetail {
    user: AdminUser
    family: AdminFamily
    providers: string[]
    videoUploadCount: number
}

export interface AdminStats {
    totals: {families: number; users: number; premiumFamilies: number; videos: number; albums: number; storageBytes: number; aiJobs: number}
    signups: {last7Days: {users: number; families: number}; last30Days: {users: number; families: number}}
    dailySignups: {date: string; users: number; families: number}[]
    latestUsers: AdminUser[]
    latestFamilies: AdminFamily[]
    billingEnabled: boolean
}

export interface AdminSubscriptions extends AdminPage<AdminFamily & {ownerEmail: string | null}> {
    billingEnabled: boolean
    promoEndsAt: number
    premiumPromoActive: boolean
}

export interface AdminSettingItem {
    key: string
    envKey: string
    label: string
    type: "string" | "number" | "boolean"
    secret: boolean
    configured: boolean
    value: string | number | boolean | null
    defaultValue: string | number | boolean | null
    effectiveValue?: string | null
    isDefault: boolean
}

export interface AdminSettingGroup {
    id: string
    title: string
    description: string
    status?: string
    items: AdminSettingItem[]
}

export interface AdminSettings {
    readOnly: true
    source: "infisical" | "environment"
    infisical: {
        configured: boolean
        environment: string
        secretPath: string
        siteUrl: string
    }
    summary: {
        total: number
        customized: number
        secretsTotal: number
        secretsConfigured: number
    }
    groups: AdminSettingGroup[]
}

export interface AdminHighlights {
    enabled: boolean
    /** UTC month of `runs` and `cost`, `2026-12`. */
    month: string
    /** Films by state, and failed runs by error, over the last 90 days. */
    states: Record<string, number>
    errors: Record<string, number>
    /** When the film in the making that has been quiet the longest last did something. */
    oldestSignOfLife: number | null
    runs: {films: number; edits: number; withoutFilm: number}
    /** US dollars. */
    cost: {spent: number; reserved: number; highestRun: number; monthlyLimit: number}
}
