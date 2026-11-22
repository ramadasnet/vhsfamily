<script setup lang="ts">
import type {FamilyDTO, FamilyInviteDTO, FamilyMemberDTO, PlanLimits, PlanUsage} from "~~/shared/types"

const {t, date} = useI18n()
useSeoMeta({title: () => t("family.title")})

interface FamilyResponse {
    family: FamilyDTO
    members: FamilyMemberDTO[]
    limits: PlanLimits
    usage: PlanUsage
    billing: {
        enabled: boolean
        canBuyCredits: boolean
        creditBalance: number | null
        aiCreditPrice: number
    }
}

const route = useRoute()
const {user} = useUserSession()
const {isOwner, refresh: refreshMe} = useMe()
const {data, refresh} = await useFetch<FamilyResponse>("/api/family")
const {data: invites, refresh: refreshInvites} = await useFetch<FamilyInviteDTO[]>("/api/family/invites", {default: () => []})

const family = computed(() => data.value!.family)
const billing = computed(() => data.value?.billing)
const isDev = import.meta.dev

// Returning from a Creem checkout (?billing=premium|credits): confirm and refresh once.
const billingNotice = ref<string | null>(route.query.billing === "premium" || route.query.billing === "credits" ? t("family.billingNotice") : null)
if (billingNotice.value) refresh()

// Wallet balance expressed as how many extra AI creations it still covers.
const extraAiCreations = computed(() => {
    const b = billing.value
    if (!b?.enabled || b.creditBalance === null || !(b.aiCreditPrice > 0)) return null
    return Math.floor(b.creditBalance / b.aiCreditPrice)
})

// --- rename -------------------------------------------------------------------
const renaming = ref(false)
const newName = ref("")
const savingName = ref(false)
function startRename() {
    newName.value = family.value.name
    renaming.value = true
}
async function rename() {
    savingName.value = true
    try {
        await $fetch("/api/family", {method: "PATCH", body: {name: newName.value}})
        renaming.value = false
        await Promise.all([refresh(), refreshMe()])
    } finally {
        savingName.value = false
    }
}

// --- invites ------------------------------------------------------------------
const inviteEmail = ref("")
const creatingInvite = ref(false)
const copied = ref<string | null>(null)
async function createInvite() {
    creatingInvite.value = true
    try {
        const invite = await $fetch<FamilyInviteDTO>("/api/family/invites", {method: "POST", body: {email: inviteEmail.value}})
        inviteEmail.value = ""
        await refreshInvites()
        await copy(invite)
    } finally {
        creatingInvite.value = false
    }
}
async function copy(invite: FamilyInviteDTO) {
    try {
        await navigator.clipboard.writeText(invite.url)
        copied.value = invite.id
        setTimeout(() => (copied.value = null), 2000)
    } catch {
        // clipboard unavailable; URL is visible anyway
    }
}
async function revoke(id: string) {
    await $fetch(`/api/family/invites/${id}`, {method: "DELETE"})
    await refreshInvites()
}
function share(invite: FamilyInviteDTO) {
    if (navigator.share) {
        navigator.share({title: t("family.shareTitle", {family: family.value.name}), url: invite.url}).catch(() => {})
    } else {
        copy(invite)
    }
}

// --- members ------------------------------------------------------------------
const removing = ref<FamilyMemberDTO | null>(null)
async function removeMember() {
    if (!removing.value) return
    await $fetch(`/api/family/members/${removing.value.id}`, {method: "DELETE"})
    removing.value = null
    await refresh()
}

// --- plan ---------------------------------------------------------------------
const planMessage = ref<string | null>(null)
const planBusy = ref(false)
async function changePlan(plan: "free" | "premium") {
    planBusy.value = true
    planMessage.value = null
    try {
        const res = await $fetch<{url?: string; plan?: string; dev?: boolean}>("/api/family/plan", {method: "POST", body: {plan}})
        if (res.url) {
            window.location.href = res.url
            return
        }
        await Promise.all([refresh(), refreshMe()])
        if (res.dev) planMessage.value = t("family.planSwitched", {plan})
    } catch (e) {
        planMessage.value = errorMessage(e)
    } finally {
        planBusy.value = false
    }
}

async function buyCredits() {
    planBusy.value = true
    planMessage.value = null
    try {
        const res = await $fetch<{url?: string}>("/api/family/credits", {method: "POST"})
        if (res.url) {
            window.location.href = res.url
            return
        }
    } catch (e) {
        planMessage.value = errorMessage(e)
    } finally {
        planBusy.value = false
    }
}

const initials = (name: string) =>
    name
        .split(/\s+/)
        .map((p) => p[0])
        .join("")
        .slice(0, 2)
        .toUpperCase()

// Localized plan and role names.
const planNames = computed(() => ({free: t("family.plans.free"), premium: t("family.plans.premium")}))
const roleNames = computed(() => ({owner: t("family.roles.owner"), member: t("family.roles.member")}))
</script>

<template>
    <div v-if="data" class="mx-auto max-w-4xl px-4 pb-20 pt-8 md:px-8">
        <!-- Header -->
        <div class="flex flex-wrap items-start justify-between gap-4">
            <div>
                <p class="text-[11px] font-bold uppercase tracking-widest text-white/50">{{ $t("family.yourFamily") }}</p>
                <div class="flex items-center gap-3">
                    <h1 class="text-3xl font-black md:text-4xl">{{ family.name }}</h1>
                    <button v-if="isOwner" type="button" class="rounded-sm bg-white/10 px-2.5 py-1 text-xs font-semibold hover:bg-white/20" @click="startRename">{{ $t("family.rename") }}</button>
                </div>
                <p class="mt-1 text-sm text-muted">{{ data.members.length }} {{ $t("common.members", {count: data.members.length}) }} · {{ $t("family.since", {date: date(family.createdAt, {month: "long", year: "numeric"})}) }}</p>
            </div>
            <span class="rounded-sm px-3 py-1 text-xs font-black uppercase tracking-wide" :class="family.plan === 'premium' ? 'bg-amber-400 text-black' : 'bg-white/10 text-white/80'">{{ $t("family.planBadge", {plan: planNames[family.plan]}) }}</span>
        </div>

        <!-- Members -->
        <section class="mt-10">
            <h2 class="text-xl font-bold">{{ $t("family.membersTitle") }}</h2>
            <ul class="mt-3 divide-y divide-white/10 rounded-md border border-white/10 bg-surface-2">
                <li v-for="m in data.members" :key="m.id" class="flex items-center gap-3 px-4 py-3">
                    <img v-if="m.avatarUrl" :src="m.avatarUrl" :alt="m.name" class="h-9 w-9 rounded-sm object-cover" referrerpolicy="no-referrer" />
                    <span v-else class="flex h-9 w-9 items-center justify-center rounded-sm bg-brand text-xs font-bold">{{ initials(m.name) }}</span>
                    <div class="min-w-0 flex-1">
                        <p class="truncate font-semibold">
                            {{ m.name }} <span v-if="m.id === user?.id" class="text-xs font-normal text-white/50">{{ $t("family.you") }}</span>
                        </p>
                        <p class="truncate text-xs text-white/50">{{ m.email ?? $t("family.noEmail") }}</p>
                    </div>
                    <span class="rounded-sm bg-white/10 px-2 py-0.5 text-[11px] font-semibold uppercase text-white/70">{{ roleNames[m.role] }}</span>
                    <button v-if="isOwner && m.id !== user?.id" type="button" class="rounded-sm px-2 py-1 text-xs font-semibold text-red-300 hover:bg-red-500/20" @click="removing = m">{{ $t("common.remove") }}</button>
                </li>
            </ul>
        </section>

        <!-- Invites -->
        <section id="invite" class="mt-10">
            <h2 class="text-xl font-bold">{{ $t("family.inviteTitle") }}</h2>
            <p class="mt-1 text-sm text-white/60">{{ $t("family.inviteText", {family: family.name}) }}</p>
            <form class="mt-3 flex flex-col gap-2 sm:flex-row" @submit.prevent="createInvite">
                <input v-model="inviteEmail" type="email" :placeholder="$t('family.emailPlaceholder')" class="flex-1 rounded-sm border border-white/15 bg-black/40 px-3 py-2 text-sm outline-none placeholder:text-white/30 focus:border-white/60" />
                <button type="submit" class="rounded-sm bg-white px-5 py-2 text-sm font-bold text-black transition hover:bg-white/80 disabled:opacity-50" :disabled="creatingInvite">
                    {{ creatingInvite ? $t("family.creating") : $t("family.createInvite") }}
                </button>
            </form>

            <ul v-if="invites.length" class="mt-4 space-y-2">
                <li v-for="inv in invites" :key="inv.id" class="flex flex-wrap items-center gap-3 rounded-md border border-white/10 bg-surface-2 px-4 py-3">
                    <div class="min-w-0 flex-1">
                        <p class="truncate font-mono text-xs text-white/80">{{ inv.url }}</p>
                        <p class="text-xs text-white/50">
                            <template v-if="inv.email">{{ $t("family.forEmail", {email: inv.email}) }} · </template>{{ $t("family.invitedBy", {name: inv.invitedByName}) }} · {{ $t("family.expires", {date: date(inv.expiresAt)}) }}
                        </p>
                    </div>
                    <button type="button" class="rounded-sm bg-white/10 px-3 py-1.5 text-xs font-semibold hover:bg-white/20" @click="copy(inv)">{{ copied === inv.id ? $t("common.copied") : $t("common.copy") }}</button>
                    <button type="button" class="rounded-sm bg-white/10 px-3 py-1.5 text-xs font-semibold hover:bg-white/20" @click="share(inv)">{{ $t("common.share") }}</button>
                    <button type="button" class="rounded-sm px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/20" @click="revoke(inv.id)">{{ $t("family.revoke") }}</button>
                </li>
            </ul>
        </section>

        <!-- Plan -->
        <section id="plan" class="mt-10">
            <h2 class="text-xl font-bold">{{ $t("family.planTitle") }}</h2>
            <p v-if="billingNotice" class="mt-3 rounded-sm border border-emerald-400/40 bg-emerald-400/10 px-3 py-2 text-sm text-emerald-200">{{ billingNotice }}</p>
            <div class="mt-3 grid gap-4 md:grid-cols-2">
                <div class="rounded-md border p-5" :class="family.plan === 'free' ? 'border-white/60 bg-white/[0.04]' : 'border-white/10'">
                    <p class="text-lg font-bold">{{ $t("family.plans.free") }}</p>
                    <p class="text-sm text-white/60">{{ $t("family.freeTagline") }}</p>
                    <ul class="mt-4 space-y-1.5 text-sm text-white/85">
                        <li>✓ {{ $t("family.freeFeatAlbums", {max: PLAN_LIMITS.free.maxAlbums}) }}</li>
                        <li>✓ {{ $t("family.freeFeatVideos", {max: PLAN_LIMITS.free.maxVideos}) }}</li>
                        <li>✓ {{ $t("family.freeFeatMembers") }}</li>
                        <li>✓ {{ $t("family.freeFeatAi", {max: PLAN_LIMITS.free.includedAiCreations}) }}</li>
                        <li>✓ {{ $t("family.freeFeatFilters") }}</li>
                    </ul>
                    <p class="mt-4 text-xs text-white/50">
                        {{
                            $t("family.usage", {
                                albums: data.usage.albums,
                                maxAlbums: PLAN_LIMITS.free.maxAlbums,
                                videos: data.usage.videos,
                                maxVideos: PLAN_LIMITS.free.maxVideos,
                                ai: data.usage.aiCreations,
                                maxAi: PLAN_LIMITS.free.includedAiCreations
                            })
                        }}
                    </p>
                </div>
                <div class="relative overflow-hidden rounded-md border p-5" :class="family.plan === 'premium' ? 'border-amber-400 bg-amber-400/5' : 'border-white/10'">
                    <div class="absolute -right-10 -top-10 h-32 w-32 rounded-full bg-amber-400/20 blur-2xl" />
                    <p class="text-lg font-bold">{{ $t("family.plans.premium") }}</p>
                    <p class="text-sm text-white/60">{{ $t("family.premiumTagline") }}</p>
                    <ul class="mt-4 space-y-1.5 text-sm text-white/85">
                        <li>✓ {{ $t("family.premiumFeatUnlimited") }}</li>
                        <li>✓ {{ $t("family.premiumFeatSize", {size: formatBytes(PLAN_LIMITS.premium.maxVideoBytes)}) }}</li>
                        <li>✓ {{ $t("family.premiumFeatStorage", {size: formatBytes(PLAN_LIMITS.premium.includedStorageBytes)}) }}</li>
                        <li>✓ {{ $t("family.premiumFeatAi", {max: PLAN_LIMITS.premium.includedAiCreations}) }}</li>
                        <li>✓ {{ $t("family.premiumFeatFree") }}</li>
                        <li>✓ {{ $t("family.premiumFeatStories") }}</li>
                    </ul>
                    <p v-if="family.plan === 'premium'" class="mt-4 text-xs text-white/50">
                        {{ $t("family.premiumUsage", {used: formatBytes(data.usage.storageBytes), max: formatBytes(PLAN_LIMITS.premium.includedStorageBytes), ai: data.usage.aiCreations, maxAi: PLAN_LIMITS.premium.includedAiCreations}) }}
                    </p>
                    <p v-if="extraAiCreations !== null" class="mt-1 text-xs text-white/50">{{ $t("family.aiCredits", {count: extraAiCreations}) }}</p>
                    <p v-if="family.promoEndsAt" class="mt-4 text-sm font-semibold text-amber-200">{{ $t("family.promoNote", {date: date(family.promoEndsAt - 1, {day: "numeric", month: "long", year: "numeric", timeZone: "UTC"})}) }}</p>
                    <div v-if="isOwner" class="mt-4 flex flex-wrap gap-2">
                        <button v-if="family.plan === 'free'" type="button" class="rounded-sm bg-amber-400 px-4 py-2 text-sm font-bold text-black transition hover:bg-amber-300 disabled:opacity-50" :disabled="planBusy" @click="changePlan('premium')">
                            {{ $t("family.upgrade") }}
                        </button>
                        <button v-else-if="!family.promoEndsAt" type="button" class="rounded-sm bg-white/10 px-4 py-2 text-sm font-semibold transition hover:bg-white/20 disabled:opacity-50" :disabled="planBusy" @click="changePlan('free')">{{ $t("family.manage") }}</button>
                        <button v-if="billing?.canBuyCredits" type="button" class="rounded-sm bg-white/10 px-4 py-2 text-sm font-semibold transition hover:bg-white/20 disabled:opacity-50" :disabled="planBusy" @click="buyCredits">
                            {{ $t("family.buyCredits") }}
                        </button>
                    </div>
                    <p v-else class="mt-4 text-xs text-white/50">{{ $t("family.ownerOnly") }}</p>
                    <p v-if="planMessage" class="mt-3 text-sm text-amber-200">{{ planMessage }}</p>
                    <p v-if="isDev" class="mt-2 text-[11px] text-white/40">{{ $t("family.devNote") }}</p>
                </div>
            </div>
        </section>

        <UiModal :open="renaming" :title="$t('family.renameTitle')" size="sm" @close="renaming = false">
            <form @submit.prevent="rename">
                <input v-model="newName" type="text" maxlength="60" required class="w-full rounded-sm border border-white/15 bg-black/40 px-3 py-2 outline-none focus:border-white/60" />
            </form>
            <template #footer>
                <button type="button" class="px-4 py-2 text-sm font-semibold text-white/70 hover:text-white" @click="renaming = false">{{ $t("common.cancel") }}</button>
                <button type="button" class="rounded-sm bg-white px-4 py-2 text-sm font-bold text-black hover:bg-white/80 disabled:opacity-50" :disabled="savingName || !newName.trim()" @click="rename">{{ $t("common.save") }}</button>
            </template>
        </UiModal>

        <UiModal :open="!!removing" :title="$t('family.removeTitle')" size="sm" @close="removing = null">
            <p class="text-sm text-white/80">{{ $t("family.removeText", {name: removing?.name}) }}</p>
            <template #footer>
                <button type="button" class="px-4 py-2 text-sm font-semibold text-white/70 hover:text-white" @click="removing = null">{{ $t("common.cancel") }}</button>
                <button type="button" class="rounded-sm bg-brand px-4 py-2 text-sm font-bold hover:bg-brand-dark" @click="removeMember">{{ $t("common.remove") }}</button>
            </template>
        </UiModal>
    </div>
</template>
