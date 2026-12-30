<script setup lang="ts">
import type {CreatedInviteDTO, FamilyInviteDTO, FamilyMemberDTO} from "~~/shared/types"

const {t, date} = useI18n()
useSeoMeta({title: () => t("family.title")})

const {user} = useUserSession()
const {isOwner, refresh: refreshMe} = useMe()
const {data, refresh} = await useFetch("/api/family")
const {data: invites, refresh: refreshInvites} = await useFetch<FamilyInviteDTO[]>("/api/family/invites", {default: () => []})

const family = computed(() => data.value!.family)
const usageStats = computed(() => {
    if (!data.value) return []
    const {usage, limits} = data.value
    return [
        {label: t("nav.albums"), value: usage.albums, detail: limits.maxAlbums === null ? t("family.unlimited") : t("family.limit", {limit: limits.maxAlbums})},
        {label: t("family.videos"), value: usage.videos, detail: limits.maxVideos === null ? t("family.unlimited") : t("family.limit", {limit: limits.maxVideos})},
        {label: t("family.storage"), value: formatBytes(usage.storageBytes), detail: limits.includedStorageBytes === null ? null : t("family.storageIncluded", {size: formatBytes(limits.includedStorageBytes)})},
        {label: t("family.aiCreations"), value: usage.aiCreations, detail: t(limits.aiCreationsPeriod === "month" ? "family.aiMonthlyLimit" : "family.aiLifetimeLimit", {limit: limits.includedAiCreations})}
    ]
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
const inviteNotice = ref<{id?: string; sent: boolean; text: string} | null>(null)
async function createInvite() {
    creatingInvite.value = true
    inviteNotice.value = null
    try {
        const {email, emailStatus, ...invite} = await $fetch<CreatedInviteDTO>("/api/family/invites", {method: "POST", body: {email: inviteEmail.value.trim()}})
        const sent = emailStatus === "sent"
        if (email) inviteNotice.value = {id: invite.id, sent, text: t(sent ? "family.emailSent" : emailStatus === "limited" ? "family.emailLimited" : "family.emailFailed", {email})}
        inviteEmail.value = ""
        await refreshInvites()
        if (!sent) await copy(invite)
    } catch {
        inviteNotice.value ??= {sent: false, text: t("family.inviteFailed")}
    } finally {
        creatingInvite.value = false
    }
}
async function copy(invite: Pick<FamilyInviteDTO, "id" | "url">) {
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
    if (inviteNotice.value?.id === id) inviteNotice.value = null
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
                <div class="flex items-center gap-3">
                    <h1 class="text-3xl font-black md:text-4xl">{{ family.name }}</h1>
                    <button v-if="isOwner" type="button" class="rounded-sm bg-ink/5 px-2.5 py-1 text-xs font-semibold hover:bg-ink/5" @click="startRename">{{ $t("family.rename") }}</button>
                </div>
                <p class="mt-1 text-sm text-muted">{{ data.members.length }} {{ $t("common.members", {count: data.members.length}) }} · {{ $t("family.since", {date: date(family.createdAt, {month: "long", year: "numeric"})}) }}</p>
            </div>
            <NuxtLink to="/billing" class="rounded-sm px-3 py-1 text-xs font-black uppercase tracking-wide hover:underline" :class="family.plan === 'premium' ? 'bg-amber-400 text-black' : 'bg-ink/5 text-ink'">{{ $t("family.planBadge", {plan: planNames[family.plan]}) }}</NuxtLink>
        </div>

        <section class="mt-8" aria-labelledby="family-usage">
            <h2 id="family-usage" class="text-xl font-bold">{{ $t("family.usageTitle") }}</h2>
            <dl class="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div v-for="stat in usageStats" :key="stat.label" class="rounded-md border border-ink/15 bg-surface-2 p-3 sm:p-4">
                    <dt class="text-xs font-semibold text-muted">{{ stat.label }}</dt>
                    <dd class="mt-1.5 text-xl font-black tabular-nums">{{ stat.value }}</dd>
                    <dd v-if="stat.detail" class="mt-1 text-xs text-muted">{{ stat.detail }}</dd>
                </div>
            </dl>
        </section>

        <!-- Members -->
        <section class="mt-10">
            <h2 class="text-xl font-bold">{{ $t("family.membersTitle") }}</h2>
            <ul class="mt-3 divide-y divide-ink/15 rounded-md border border-ink/15 bg-surface-2">
                <li v-for="m in data.members" :key="m.id" class="flex items-center gap-3 px-4 py-3">
                    <img v-if="m.avatarUrl" :src="m.avatarUrl" :alt="m.name" class="h-9 w-9 rounded-sm object-cover" referrerpolicy="no-referrer" />
                    <span v-else class="flex h-9 w-9 items-center justify-center rounded-sm bg-brand text-white text-xs font-bold">{{ initials(m.name) }}</span>
                    <div class="min-w-0 flex-1">
                        <p class="truncate font-semibold">
                            {{ m.name }} <span v-if="m.id === user?.id" class="text-xs font-normal text-muted">{{ $t("family.you") }}</span>
                        </p>
                        <p class="truncate text-xs text-muted">{{ m.email ?? $t("family.noEmail") }}</p>
                    </div>
                    <span class="rounded-sm bg-ink/5 px-2 py-0.5 text-[11px] font-semibold uppercase text-muted">{{ roleNames[m.role] }}</span>
                    <button v-if="isOwner && m.id !== user?.id" type="button" class="rounded-sm px-2 py-1 text-xs font-semibold text-red-800 hover:bg-red-500/20" @click="removing = m">{{ $t("common.remove") }}</button>
                </li>
            </ul>
        </section>

        <!-- Invites -->
        <section id="invite" class="mt-10">
            <h2 class="text-xl font-bold">{{ $t("family.inviteTitle") }}</h2>
            <p class="mt-1 text-sm text-muted">{{ $t("family.inviteText", {family: family.name}) }}</p>
            <form class="mt-3 flex flex-col gap-2 sm:flex-row" @submit.prevent="createInvite">
                <input v-model="inviteEmail" type="email" :placeholder="$t('family.emailPlaceholder')" class="flex-1 rounded-sm border border-ink/15 bg-surface-2 px-3 py-2 text-sm outline-none placeholder:text-muted focus:border-brand" />
                <button type="submit" class="rounded-sm bg-brand px-5 py-2 text-sm font-bold text-white transition hover:bg-brand-dark disabled:opacity-50" :disabled="creatingInvite">
                    {{ inviteEmail.trim() ? $t(creatingInvite ? "family.sending" : "family.sendInvite") : $t(creatingInvite ? "family.creating" : "family.createInvite") }}
                </button>
            </form>
            <p v-if="inviteNotice" :role="inviteNotice.sent ? 'status' : 'alert'" class="mt-3 rounded-sm border px-3 py-2 text-sm break-words" :class="inviteNotice.sent ? 'border-sage/40 bg-sage/10 text-sage' : 'border-red-800/30 bg-red-500/10 text-red-800'">{{ inviteNotice.text }}</p>

            <ul v-if="invites.length" class="mt-4 space-y-2">
                <li v-for="inv in invites" :key="inv.id" class="flex flex-wrap items-center gap-3 rounded-md border border-ink/15 bg-surface-2 px-4 py-3">
                    <div class="w-full min-w-0 sm:w-auto sm:flex-1">
                        <p class="truncate font-mono text-xs text-ink">{{ inv.url }}</p>
                        <p class="text-xs break-words text-muted">
                            <template v-if="inv.email">{{ $t(inv.emailedAt ? "family.emailedTo" : "family.forEmailUnsent", {email: inv.email}) }} · </template>{{ $t("family.invitedBy", {name: inv.invitedByName}) }} · {{ $t("family.expires", {date: date(inv.expiresAt)}) }}
                        </p>
                    </div>
                    <button type="button" class="rounded-sm bg-ink/5 px-3 py-1.5 text-xs font-semibold hover:bg-ink/5" @click="copy(inv)">{{ copied === inv.id ? $t("common.copied") : $t("common.copy") }}</button>
                    <button type="button" class="rounded-sm bg-ink/5 px-3 py-1.5 text-xs font-semibold hover:bg-ink/5" @click="share(inv)">{{ $t("common.share") }}</button>
                    <button type="button" class="rounded-sm px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-500/20" @click="revoke(inv.id)">{{ $t("family.revoke") }}</button>
                </li>
            </ul>
        </section>

        <UiModal :open="renaming" :title="$t('family.renameTitle')" size="sm" @close="renaming = false">
            <form @submit.prevent="rename">
                <input v-model="newName" type="text" maxlength="60" required class="w-full rounded-sm border border-ink/15 bg-surface-2 px-3 py-2 outline-none focus:border-brand" />
            </form>
            <template #footer>
                <button type="button" class="px-4 py-2 text-sm font-semibold text-muted hover:text-ink" @click="renaming = false">{{ $t("common.cancel") }}</button>
                <button type="button" class="rounded-sm bg-brand px-4 py-2 text-sm font-bold text-white hover:bg-brand-dark disabled:opacity-50" :disabled="savingName || !newName.trim()" @click="rename">{{ $t("common.save") }}</button>
            </template>
        </UiModal>

        <UiModal :open="!!removing" :title="$t('family.removeTitle')" size="sm" @close="removing = null">
            <p class="text-sm text-ink">{{ $t("family.removeText", {name: removing?.name}) }}</p>
            <template #footer>
                <button type="button" class="px-4 py-2 text-sm font-semibold text-muted hover:text-ink" @click="removing = null">{{ $t("common.cancel") }}</button>
                <button type="button" class="rounded-sm bg-brand text-white px-4 py-2 text-sm font-bold hover:bg-brand-dark" @click="removeMember">{{ $t("common.remove") }}</button>
            </template>
        </UiModal>
    </div>
</template>
