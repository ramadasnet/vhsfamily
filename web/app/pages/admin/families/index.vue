<script setup lang="ts">
import type {AdminFamily, AdminPage} from "~~/shared/types/admin"
import {formatBytes, formatDate} from "~~/shared/utils/format"

definePageMeta({layout: "admin", middleware: "admin"})
useSeoMeta({title: "Admin · Families"})
const route = useRoute()
const {search, query, update} = useAdminFilters()
const plan = computed(() => typeof route.query.plan === "string" ? route.query.plan : "")
const filters = computed(() => ({...query.value, plan: plan.value || undefined}))
const {data, status, error, refresh} = await useFetch<AdminPage<AdminFamily>>("/api/admin/families", {query: filters})
</script>

<template>
    <header class="mb-8"><p class="eyebrow">Community</p><h1 class="mt-2 text-4xl sm:text-5xl">Families</h1><p class="mt-3 text-muted">Manage the homes behind the memories.</p></header>
    <form class="mb-6 flex flex-col gap-4 sm:flex-row" @submit.prevent><label class="flex-1 text-xs font-semibold text-muted">Search families<input v-model="search" type="search" placeholder="Name or family ID" class="mt-2 min-h-11 w-full rounded-md border border-ink/20 bg-surface-2 px-4 text-sm text-ink" /></label><label class="text-xs font-semibold text-muted">Stored plan<select :value="plan" class="mt-2 block min-h-11 w-full rounded-md border border-ink/20 bg-surface-2 px-4 text-sm text-ink sm:w-44" @change="update({plan: ($event.target as HTMLSelectElement).value || undefined, page: undefined})"><option value="">All plans</option><option value="free">Free</option><option value="premium">Premium</option></select></label></form>
    <AdminRequestState :pending="status === 'pending'" :error="error" @retry="refresh">
        <template v-if="data">
            <div v-if="!data.items.length" class="rounded-lg border border-ink/15 bg-surface-2 p-10 text-center"><h2 class="text-2xl">No families found</h2><p class="mt-2 text-muted">Try a different name, ID or plan.</p></div>
            <div v-else class="overflow-hidden rounded-lg border border-ink/15 bg-surface-2">
                <table class="hidden w-full text-left text-sm lg:table"><thead class="border-b border-ink/15 bg-surface/60 text-xs text-muted"><tr><th class="px-5 py-4">Family</th><th class="p-4">Plan / effective</th><th class="p-4">Members</th><th class="p-4">Videos</th><th class="p-4">Storage</th><th class="p-4">Created</th></tr></thead><tbody class="divide-y divide-ink/10"><tr v-for="family in data.items" :key="family.id" class="hover:bg-surface/60"><td class="px-5 py-3"><NuxtLink :to="`/admin/families/${family.id}`" class="flex min-h-11 items-center font-semibold text-brand">{{ family.name }}</NuxtLink><p class="max-w-40 truncate text-xs text-muted" :title="family.id">{{ family.id }}</p></td><td class="p-4 capitalize">{{ family.plan }} / {{ family.effectivePlan }}</td><td class="p-4">{{ family.memberCount }}</td><td class="p-4">{{ family.videoCount }}</td><td class="p-4 whitespace-nowrap">{{ formatBytes(family.storageBytes) }}</td><td class="p-4 whitespace-nowrap">{{ formatDate(family.createdAt) }}</td></tr></tbody></table>
                <ul class="divide-y divide-ink/10 lg:hidden"><li v-for="family in data.items" :key="family.id" class="p-5"><NuxtLink :to="`/admin/families/${family.id}`" class="flex min-h-11 items-center justify-between gap-3 font-semibold text-brand">{{ family.name }} <span>↗</span></NuxtLink><p class="mt-1 break-all text-xs text-muted">{{ family.id }}</p><div class="mt-4 grid grid-cols-2 gap-3 text-sm"><p><span class="block text-xs text-muted">Stored / effective plan</span>{{ family.plan }} / {{ family.effectivePlan }}</p><p><span class="block text-xs text-muted">Storage</span>{{ formatBytes(family.storageBytes) }}</p><p>{{ family.memberCount }} members · {{ family.videoCount }} videos</p><p class="text-muted">{{ formatDate(family.createdAt) }}</p></div></li></ul>
            </div>
            <AdminPagination :page="data.page" :page-size="data.pageSize" :total="data.total" @change="update({page: $event})" />
        </template>
    </AdminRequestState>
</template>
