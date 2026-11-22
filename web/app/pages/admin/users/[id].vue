<script setup lang="ts">
import type {AdminUserDetail} from "~~/shared/types/admin"
import type {FamilyRole} from "~~/shared/types"
import {formatDate} from "~~/shared/utils/format"

definePageMeta({layout: "admin", middleware: "admin"})
useSeoMeta({title: "Admin · User details"})
const route = useRoute()
const url = computed(() => `/api/admin/users/${route.params.id}`)
const {data, status, error, refresh} = await useFetch<AdminUserDetail>(url)
const form = reactive({name: "", email: "", role: "member" as FamilyRole, familyId: ""})
watch(data, (value) => { if (value) Object.assign(form, {name: value.user.name, email: value.user.email || "", role: value.user.role, familyId: value.user.familyId}) }, {immediate: true})
const busy = ref(false)
const message = ref("")
const saveError = ref("")
const deleting = ref(false)
const deleteError = ref("")
const confirmDelete = ref(false)
async function save() {
    busy.value = true
    message.value = saveError.value = ""
    try {
        await $fetch(url.value, {method: "PATCH", body: {...form, email: form.email.trim() || null}})
        await refresh()
        message.value = "User updated successfully."
    } catch (error) { saveError.value = (error as {data?: {statusMessage?: string}}).data?.statusMessage || "Could not save changes. Check the family ID and try again." }
    finally { busy.value = false }
}
async function remove() {
    deleting.value = true
    deleteError.value = ""
    try {
        await $fetch(url.value, {method: "DELETE"})
        await navigateTo("/admin/users")
    } catch (error) { deleteError.value = (error as {data?: {statusMessage?: string}}).data?.statusMessage || "Could not delete this user." }
    finally { deleting.value = false }
}
</script>

<template>
    <NuxtLink to="/admin/users" class="mb-4 inline-flex min-h-11 items-center text-sm text-brand">← All users</NuxtLink>
    <AdminRequestState :pending="status === 'pending'" :error="error" @retry="refresh"><template v-if="data">
        <header class="mb-8"><p class="eyebrow">User details</p><div class="mt-3 flex items-center gap-4"><img v-if="data.user.avatarUrl" :src="data.user.avatarUrl" alt="" referrerpolicy="no-referrer" class="h-16 w-16 rounded-full object-cover" /><h1 class="break-words text-4xl sm:text-5xl">{{ data.user.name }}</h1><span v-if="data.user.isAdmin" class="rounded-full bg-sage/10 px-3 py-1 text-xs font-semibold text-sage">Admin</span></div><p class="mt-3 break-all font-mono text-xs text-muted">{{ data.user.id }}</p></header>
        <div class="grid items-start gap-6 xl:grid-cols-2"><section class="rounded-lg border border-ink/15 bg-surface-2 p-6"><h2 class="text-2xl">Profile settings</h2><form class="mt-5 space-y-4" @submit.prevent="save"><label class="block text-sm font-semibold">Name<input v-model="form.name" required maxlength="100" class="mt-2 min-h-11 w-full rounded-md border border-ink/20 bg-surface px-3 font-normal" /></label><label class="block text-sm font-semibold">Email<input v-model="form.email" type="email" class="mt-2 min-h-11 w-full rounded-md border border-ink/20 bg-surface px-3 font-normal" /></label><label class="block text-sm font-semibold">Role<select v-model="form.role" class="mt-2 min-h-11 w-full rounded-md border border-ink/20 bg-surface px-3 font-normal"><option value="owner">Owner</option><option value="member">Member</option></select></label><label class="block text-sm font-semibold">Family ID<input v-model="form.familyId" required class="mt-2 min-h-11 w-full rounded-md border border-ink/20 bg-surface px-3 font-mono text-xs font-normal" /></label><p class="text-xs leading-relaxed text-muted">Use an existing family ID to move this user. Family content stays with the remaining owner. A last owner is replaced by the earliest remaining member.</p><p v-if="message" role="status" class="text-sm text-sage">{{ message }}</p><p v-if="saveError" role="alert" class="text-sm text-brand">{{ saveError }}</p><button class="button-primary disabled:opacity-50" :disabled="busy">{{ busy ? 'Saving…' : 'Save changes' }}</button></form></section>
            <section class="rounded-lg border border-ink/15 bg-surface-2 p-6"><h2 class="text-2xl">Account at a glance</h2><dl class="mt-5 space-y-5 text-sm"><div><dt class="text-xs text-muted">Family</dt><dd><NuxtLink :to="`/admin/families/${data.family.id}`" class="inline-flex min-h-11 items-center font-semibold text-brand">{{ data.family.name }} ↗</NuxtLink></dd></div><div><dt class="text-xs text-muted">Login providers</dt><dd class="mt-1">{{ data.providers.join(', ') || 'None linked' }}</dd></div><div><dt class="text-xs text-muted">Video uploads</dt><dd class="mt-1">{{ data.videoUploadCount }}</dd></div><div><dt class="text-xs text-muted">Joined</dt><dd class="mt-1">{{ formatDate(data.user.createdAt) }}</dd></div><div><dt class="text-xs text-muted">Last login</dt><dd class="mt-1">{{ formatDate(data.user.lastLoginAt) }}</dd></div></dl></section>
        </div>
        <section class="mt-7 rounded-lg border border-brand/30 p-6"><h2 class="text-2xl text-brand">Danger zone</h2><p class="mt-2 text-sm leading-relaxed text-muted">You cannot delete yourself. Family content is reassigned to a remaining owner. If this is the family’s only member, the family and all its media will also be deleted.</p><button class="button-secondary mt-5 border-brand/30 text-brand" @click="confirmDelete = true">Delete user</button></section>
        <AdminDeleteConfirm :open="confirmDelete" title="Delete this user?" :busy="deleting" :error="deleteError" @close="confirmDelete = false" @confirm="remove">{{ data.user.name }} will lose access. If they are the only family member, their family and all its media will also be deleted.</AdminDeleteConfirm>
    </template></AdminRequestState>
</template>
