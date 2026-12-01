<script setup lang="ts">
import type {AdminPage, AdminUser} from "~~/shared/types/admin"
import {formatDate} from "~~/shared/utils/format"

definePageMeta({layout: "admin", middleware: "admin"})
useSeoMeta({title: "Admin · Users"})
const {search, query, update} = useAdminFilters()
const {data, status, error, refresh} = await useFetch<AdminPage<AdminUser>>("/api/admin/users", {query})
</script>

<template>
    <header class="mb-8"><p class="eyebrow">People</p><h1 class="mt-2 text-4xl sm:text-5xl">Users</h1><p class="mt-3 text-muted">Every family starts with someone.</p></header>
    <label class="mb-6 block max-w-xl text-xs font-semibold text-muted">Search users<input v-model="search" type="search" placeholder="Name, email or user ID" class="mt-2 min-h-11 w-full rounded-md border border-ink/20 bg-surface-2 px-4 text-sm text-ink" /></label>
    <AdminRequestState :pending="status === 'pending'" :error="error" @retry="refresh"><template v-if="data">
        <div v-if="!data.items.length" class="rounded-lg border border-ink/15 bg-surface-2 p-10 text-center"><h2 class="text-2xl">No users found</h2><p class="mt-2 text-muted">Try another name, email or ID.</p></div>
        <ul v-else class="divide-y divide-ink/10 rounded-lg border border-ink/15 bg-surface-2"><li v-for="user in data.items" :key="user.id" class="flex gap-4 p-5 sm:p-6"><img v-if="user.avatarUrl" :src="user.avatarUrl" alt="" class="h-11 w-11 shrink-0 rounded-full object-cover" referrerpolicy="no-referrer" /><span v-else class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-3 font-serif text-xl">{{ user.name.charAt(0) }}</span><div class="min-w-0 flex-1"><div class="flex flex-wrap items-center gap-x-3"><NuxtLink :to="`/admin/users/${user.id}`" class="flex min-h-11 items-center font-semibold text-brand">{{ user.name }} ↗</NuxtLink><span v-if="user.isAdmin" class="rounded-full bg-sage/10 px-2 py-1 text-xs font-semibold text-sage">Admin</span></div><p class="break-all text-sm">{{ user.email || 'No email address' }}</p><div class="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted"><NuxtLink :to="`/admin/families/${user.familyId}`" class="flex min-h-11 items-center underline underline-offset-4">{{ user.familyName }}</NuxtLink><span class="capitalize">{{ user.role }}</span><span>{{ user.providers.join(', ') || 'No providers' }}</span><span>Last login {{ formatDate(user.lastLoginAt) }}</span></div></div></li></ul>
        <AdminPagination :page="data.page" :page-size="data.pageSize" :total="data.total" @change="update({page: $event})" />
    </template></AdminRequestState>
</template>
