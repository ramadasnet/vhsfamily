<script setup lang="ts">
import type {FamilyDTO, FamilyInviteDTO, FamilyMemberDTO, PlanLimits, PlanUsage} from "~~/shared/types"

useSeoMeta({title: "Family"})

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
const billingNotice = ref<string | null>(route.query.billing === "premium" || route.query.billing === "credits" ? "Payment received – it can take a few seconds to apply." : null)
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
        navigator.share({title: `Join ${family.value.name} on VHS Family`, url: invite.url}).catch(() => {})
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
        if (res.dev) planMessage.value = `Plan switched to ${plan} (development mode).`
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
</script>

<template>
    <div v-if="data" class="mx-auto max-w-4xl px-4 pb-20 pt-8 md:px-8">
        <!-- Header -->
        <div class="flex flex-wrap items-start justify-between gap-4">
            <div>
                <p class="text-[11px] font-bold uppercase tracking-widest text-white/50">Your family</p>
                <div class="flex items-center gap-3">
                    <h1 class="text-3xl font-black md:text-4xl">{{ family.name }}</h1>
                    <button v-if="isOwner" type="button" class="rounded-sm bg-white/10 px-2.5 py-1 text-xs font-semibold hover:bg-white/20" @click="startRename">Rename</button>
                </div>
                <p class="mt-1 text-sm text-muted">{{ data.members.length }} {{ data.members.length === 1 ? "member" : "members" }} · since {{ formatDate(family.createdAt, {month: "long", year: "numeric"}) }}</p>
            </div>
            <span class="rounded-sm px-3 py-1 text-xs font-black uppercase tracking-wide" :class="family.plan === 'premium' ? 'bg-amber-400 text-black' : 'bg-white/10 text-white/80'">{{ family.plan }} plan</span>
        </div>

        <!-- Members -->
        <section class="mt-10">
            <h2 class="text-xl font-bold">Members</h2>
            <ul class="mt-3 divide-y divide-white/10 rounded-md border border-white/10 bg-surface-2">
                <li v-for="m in data.members" :key="m.id" class="flex items-center gap-3 px-4 py-3">
                    <img v-if="m.avatarUrl" :src="m.avatarUrl" :alt="m.name" class="h-9 w-9 rounded-sm object-cover" referrerpolicy="no-referrer" />
                    <span v-else class="flex h-9 w-9 items-center justify-center rounded-sm bg-brand text-xs font-bold">{{ initials(m.name) }}</span>
                    <div class="min-w-0 flex-1">
                        <p class="truncate font-semibold">{{ m.name }} <span v-if="m.id === user?.id" class="text-xs font-normal text-white/50">(you)</span></p>
                        <p class="truncate text-xs text-white/50">{{ m.email ?? "No e-mail shared" }}</p>
                    </div>
                    <span class="rounded-sm bg-white/10 px-2 py-0.5 text-[11px] font-semibold uppercase text-white/70">{{ m.role }}</span>
                    <button v-if="isOwner && m.id !== user?.id" type="button" class="rounded-sm px-2 py-1 text-xs font-semibold text-red-300 hover:bg-red-500/20" @click="removing = m">Remove</button>
                </li>
            </ul>
        </section>

        <!-- Invites -->
        <section id="invite" class="mt-10">
            <h2 class="text-xl font-bold">Invite family members</h2>
            <p class="mt-1 text-sm text-white/60">
                Share a link. Whoever opens it and signs in joins <strong>{{ family.name }}</strong
                >. Links expire after 7 days.
            </p>
            <form class="mt-3 flex flex-col gap-2 sm:flex-row" @submit.prevent="createInvite">
                <input
                    v-model="inviteEmail"
                    type="email"
                    placeholder="Their e-mail (optional, just for your records)"
                    class="flex-1 rounded-sm border border-white/15 bg-black/40 px-3 py-2 text-sm outline-none placeholder:text-white/30 focus:border-white/60"
                />
                <button type="submit" class="rounded-sm bg-white px-5 py-2 text-sm font-bold text-black transition hover:bg-white/80 disabled:opacity-50" :disabled="creatingInvite">
                    {{ creatingInvite ? "Creating…" : "Create invite link" }}
                </button>
            </form>

            <ul v-if="invites.length" class="mt-4 space-y-2">
                <li v-for="inv in invites" :key="inv.id" class="flex flex-wrap items-center gap-3 rounded-md border border-white/10 bg-surface-2 px-4 py-3">
                    <div class="min-w-0 flex-1">
                        <p class="truncate font-mono text-xs text-white/80">{{ inv.url }}</p>
                        <p class="text-xs text-white/50">
                            <template v-if="inv.email">For {{ inv.email }} · </template>by {{ inv.invitedByName }} · expires {{ formatDate(inv.expiresAt) }}
                        </p>
                    </div>
                    <button type="button" class="rounded-sm bg-white/10 px-3 py-1.5 text-xs font-semibold hover:bg-white/20" @click="copy(inv)">{{ copied === inv.id ? "Copied!" : "Copy" }}</button>
                    <button type="button" class="rounded-sm bg-white/10 px-3 py-1.5 text-xs font-semibold hover:bg-white/20" @click="share(inv)">Share</button>
                    <button type="button" class="rounded-sm px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/20" @click="revoke(inv.id)">Revoke</button>
                </li>
            </ul>
        </section>

        <!-- Plan -->
        <section id="plan" class="mt-10">
            <h2 class="text-xl font-bold">Plan &amp; billing</h2>
            <p v-if="billingNotice" class="mt-3 rounded-sm border border-emerald-400/40 bg-emerald-400/10 px-3 py-2 text-sm text-emerald-200">{{ billingNotice }}</p>
            <div class="mt-3 grid gap-4 md:grid-cols-2">
                <div class="rounded-md border p-5" :class="family.plan === 'free' ? 'border-white/60 bg-white/[0.04]' : 'border-white/10'">
                    <p class="text-lg font-bold">Free</p>
                    <p class="text-sm text-white/60">For trying things out</p>
                    <ul class="mt-4 space-y-1.5 text-sm text-white/85">
                        <li>✓ Up to {{ PLAN_LIMITS.free.maxAlbums }} albums</li>
                        <li>✓ Up to {{ PLAN_LIMITS.free.maxVideos }} videos</li>
                        <li>✓ Unlimited family members</li>
                        <li>✓ {{ PLAN_LIMITS.free.includedAiCreations }} AI creations to try (one-time)</li>
                        <li>✓ Playback filters</li>
                    </ul>
                    <p class="mt-4 text-xs text-white/50">
                        Using {{ data.usage.albums }}/{{ PLAN_LIMITS.free.maxAlbums }} albums · {{ data.usage.videos }}/{{ PLAN_LIMITS.free.maxVideos }} videos · AI {{ data.usage.aiCreations }}/{{ PLAN_LIMITS.free.includedAiCreations }} used
                    </p>
                </div>
                <div class="relative overflow-hidden rounded-md border p-5" :class="family.plan === 'premium' ? 'border-amber-400 bg-amber-400/5' : 'border-white/10'">
                    <div class="absolute -right-10 -top-10 h-32 w-32 rounded-full bg-amber-400/20 blur-2xl" />
                    <p class="text-lg font-bold">Premium</p>
                    <p class="text-sm text-white/60">For the whole family archive</p>
                    <ul class="mt-4 space-y-1.5 text-sm text-white/85">
                        <li>✓ Unlimited albums &amp; videos</li>
                        <li>✓ Larger files ({{ formatBytes(PLAN_LIMITS.premium.maxVideoBytes) }} each)</li>
                        <li>✓ {{ formatBytes(PLAN_LIMITS.premium.includedStorageBytes) }} storage included, extra billed per GB</li>
                        <li>✓ {{ PLAN_LIMITS.premium.includedAiCreations }} AI creations / month included, extra from AI credits</li>
                        <li>✓ Everything in Free</li>
                        <li>✓ Early access to AI video stories</li>
                    </ul>
                    <p v-if="family.plan === 'premium'" class="mt-4 text-xs text-white/50">
                        Using {{ formatBytes(data.usage.storageBytes) }} of {{ formatBytes(PLAN_LIMITS.premium.includedStorageBytes) }} storage · AI {{ data.usage.aiCreations }}/{{ PLAN_LIMITS.premium.includedAiCreations }} this month
                    </p>
                    <p v-if="extraAiCreations !== null" class="mt-1 text-xs text-white/50">AI credits: ≈ {{ extraAiCreations }} extra AI creations</p>
                    <div v-if="isOwner" class="mt-4 flex flex-wrap gap-2">
                        <button v-if="family.plan === 'free'" type="button" class="rounded-sm bg-amber-400 px-4 py-2 text-sm font-bold text-black transition hover:bg-amber-300 disabled:opacity-50" :disabled="planBusy" @click="changePlan('premium')">
                            Upgrade to Premium
                        </button>
                        <button v-else type="button" class="rounded-sm bg-white/10 px-4 py-2 text-sm font-semibold transition hover:bg-white/20 disabled:opacity-50" :disabled="planBusy" @click="changePlan('free')">Manage subscription</button>
                        <button v-if="billing?.canBuyCredits" type="button" class="rounded-sm bg-white/10 px-4 py-2 text-sm font-semibold transition hover:bg-white/20 disabled:opacity-50" :disabled="planBusy" @click="buyCredits">
                            Buy AI credits
                        </button>
                    </div>
                    <p v-else class="mt-4 text-xs text-white/50">Only the family owner can change the plan.</p>
                    <p v-if="planMessage" class="mt-3 text-sm text-amber-200">{{ planMessage }}</p>
                    <p v-if="isDev" class="mt-2 text-[11px] text-white/40">Dev mode: plan changes apply instantly without payment.</p>
                </div>
            </div>
        </section>

        <UiModal :open="renaming" title="Rename family" size="sm" @close="renaming = false">
            <form @submit.prevent="rename">
                <input v-model="newName" type="text" maxlength="60" required class="w-full rounded-sm border border-white/15 bg-black/40 px-3 py-2 outline-none focus:border-white/60" />
            </form>
            <template #footer>
                <button type="button" class="px-4 py-2 text-sm font-semibold text-white/70 hover:text-white" @click="renaming = false">Cancel</button>
                <button type="button" class="rounded-sm bg-white px-4 py-2 text-sm font-bold text-black hover:bg-white/80 disabled:opacity-50" :disabled="savingName || !newName.trim()" @click="rename">Save</button>
            </template>
        </UiModal>

        <UiModal :open="!!removing" title="Remove member?" size="sm" @close="removing = null">
            <p class="text-sm text-white/80">
                <strong>{{ removing?.name }}</strong> will lose access to this family's videos. Videos they uploaded stay here. They'll get their own empty family.
            </p>
            <template #footer>
                <button type="button" class="px-4 py-2 text-sm font-semibold text-white/70 hover:text-white" @click="removing = null">Cancel</button>
                <button type="button" class="rounded-sm bg-brand px-4 py-2 text-sm font-bold hover:bg-brand-dark" @click="removeMember">Remove</button>
            </template>
        </UiModal>
    </div>
</template>
