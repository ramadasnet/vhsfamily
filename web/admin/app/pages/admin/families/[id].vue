<script setup lang="ts">
import type {AdminFamilyDetail} from "~~/shared/types/admin"
import type {Plan} from "~~/shared/types"
import {formatBytes, formatDate} from "~~/shared/utils/format"

definePageMeta({layout: "admin", middleware: "admin"})
useSeoMeta({title: "Admin · Family details"})
const route = useRoute()
const url = computed(() => `/api/admin/families/${route.params.id}`)
const {data, status, error, refresh} = await useFetch<AdminFamilyDetail>(url)
const form = reactive({name: "", plan: "free" as Plan, billingCustomerId: "", billingSubscriptionId: ""})
watch(data, (value) => {
    if (value) Object.assign(form, {...value.family, billingCustomerId: value.family.billingCustomerId || "", billingSubscriptionId: value.family.billingSubscriptionId || ""})
}, {immediate: true})
const busy = ref(false)
const message = ref("")
const saveError = ref("")
const deleting = ref(false)
const deleteError = ref("")
const confirmDelete = ref(false)
const usage = computed(() => data.value ? [
    {label: "Videos", value: String(data.value.usage.videos), limit: data.value.limits.maxVideos ?? "Unlimited"},
    {label: "Albums", value: String(data.value.usage.albums), limit: data.value.limits.maxAlbums ?? "Unlimited"},
    {label: "Storage", value: formatBytes(data.value.usage.storageBytes), limit: data.value.limits.includedStorageBytes ? `${formatBytes(data.value.limits.includedStorageBytes)} included` : "No storage allowance"},
    {label: "AI creations", value: String(data.value.usage.aiCreations), limit: `${data.value.limits.includedAiCreations} / ${data.value.limits.aiCreationsPeriod}`}
] : [])
async function save() {
    busy.value = true
    message.value = saveError.value = ""
    try {
        await $fetch(url.value, {method: "PATCH", body: {name: form.name, plan: form.plan, billingCustomerId: form.billingCustomerId.trim() || null, billingSubscriptionId: form.billingSubscriptionId.trim() || null}})
        await refresh()
        message.value = "Family updated successfully."
    } catch (error) { saveError.value = (error as {data?: {statusMessage?: string}}).data?.statusMessage || "Could not save changes. Please try again." }
    finally { busy.value = false }
}
async function remove() {
    deleting.value = true
    deleteError.value = ""
    try {
        await $fetch(url.value, {method: "DELETE"})
        await navigateTo("/admin/families")
    } catch (error) { deleteError.value = (error as {data?: {statusMessage?: string}}).data?.statusMessage || "Could not delete this family." }
    finally { deleting.value = false }
}
</script>

<template>
    <NuxtLink to="/admin/families" class="mb-4 inline-flex min-h-11 items-center text-sm text-brand">← All families</NuxtLink>
    <AdminRequestState :pending="status === 'pending'" :error="error" @retry="refresh"><template v-if="data">
        <header class="mb-8"><p class="eyebrow">Family details</p><h1 class="mt-2 break-words text-4xl sm:text-5xl">{{ data.family.name }}</h1><p class="mt-3 break-all font-mono text-xs text-muted">{{ data.family.id }}</p><p class="mt-2 text-sm text-muted">Created {{ formatDate(data.family.createdAt) }} · Effective plan: <span class="font-semibold capitalize text-sage">{{ data.family.effectivePlan }}</span></p></header>
        <div class="grid grid-cols-2 gap-3 xl:grid-cols-4"><article v-for="item in usage" :key="item.label" class="rounded-lg border border-ink/15 bg-surface-2 p-5"><p class="text-xs text-muted">{{ item.label }}</p><p class="mt-2 font-serif text-3xl">{{ item.value }}</p><p class="mt-2 text-xs text-muted">{{ item.limit }}</p></article></div>
        <p class="mt-4 text-sm text-muted">Wallet balance: {{ data.creditBalance === null ? 'Unavailable or not connected' : `${data.creditBalance} minor units` }} · Max video size: {{ formatBytes(data.limits.maxVideoBytes) }} · {{ data.albumsCount }} total albums</p>
        <div class="mt-7 grid items-start gap-6 xl:grid-cols-2">
            <section class="rounded-lg border border-ink/15 bg-surface-2 p-6"><h2 class="text-2xl">Family settings</h2><form class="mt-5 space-y-4" @submit.prevent="save"><label class="block text-sm font-semibold">Family name<input v-model="form.name" required maxlength="60" class="mt-2 min-h-11 w-full rounded-md border border-ink/20 bg-surface px-3 font-normal" /></label><label class="block text-sm font-semibold">Stored plan<select v-model="form.plan" class="mt-2 min-h-11 w-full rounded-md border border-ink/20 bg-surface px-3 font-normal"><option value="free">Free</option><option value="premium">Premium</option></select></label><label class="block text-sm font-semibold">Billing customer ID<input v-model="form.billingCustomerId" maxlength="255" class="mt-2 min-h-11 w-full rounded-md border border-ink/20 bg-surface px-3 font-normal" /></label><label class="block text-sm font-semibold">Billing subscription ID<input v-model="form.billingSubscriptionId" maxlength="255" class="mt-2 min-h-11 w-full rounded-md border border-ink/20 bg-surface px-3 font-normal" /></label><p class="text-xs leading-relaxed text-muted">Changing these fields updates local billing records only. It does not cancel or change a subscription in Creem.</p><p v-if="message" role="status" class="text-sm text-sage">{{ message }}</p><p v-if="saveError" role="alert" class="text-sm text-brand">{{ saveError }}</p><button class="button-primary disabled:opacity-50" :disabled="busy">{{ busy ? 'Saving…' : 'Save changes' }}</button></form></section>
            <div class="space-y-6"><section class="rounded-lg border border-ink/15 bg-surface-2 p-6"><h2 class="text-2xl">Members <span class="text-muted">({{ data.members.length }})</span></h2><ul class="mt-4 divide-y divide-ink/10"><li v-for="member in data.members" :key="member.id" class="py-3"><NuxtLink :to="`/admin/users/${member.id}`" class="flex min-h-11 items-center justify-between gap-3 font-semibold text-brand">{{ member.name }} <span class="text-xs font-normal capitalize text-muted">{{ member.role }} ↗</span></NuxtLink><p class="break-all text-sm text-muted">{{ member.email || 'No email' }}</p><p class="mt-1 text-xs text-muted">Last login {{ formatDate(member.lastLoginAt) }}</p></li></ul><p v-if="!data.members.length" class="mt-4 text-sm text-muted">This family has no members.</p></section><section class="rounded-lg border border-ink/15 bg-surface-2 p-6"><h2 class="text-2xl">Pending invites</h2><p v-if="!data.pendingInvites.length" class="mt-4 text-sm text-muted">No pending invites.</p><ul v-else class="mt-4 divide-y divide-ink/10"><li v-for="invite in data.pendingInvites" :key="invite.id" class="py-3 text-sm"><p class="break-all">{{ invite.email || 'Anyone with the invite link' }}</p><p class="mt-1 text-xs text-muted">Expires {{ formatDate(invite.expiresAt) }}</p></li></ul></section></div>
        </div>
        <section class="mt-7 rounded-lg border border-brand/30 p-6"><h2 class="text-2xl text-brand">Danger zone</h2><p class="mt-2 text-sm text-muted">Permanently delete this family, its members and all its media. Your own family cannot be deleted.</p><button class="button-secondary mt-5 border-brand/30 text-brand" @click="confirmDelete = true">Delete family</button></section>
        <AdminDeleteConfirm :open="confirmDelete" title="Delete this family?" :busy="deleting" :error="deleteError" @close="confirmDelete = false" @confirm="remove">All members, videos and albums in {{ data.family.name }} will be permanently removed.</AdminDeleteConfirm>
    </template></AdminRequestState>
</template>
