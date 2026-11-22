<script setup lang="ts">
import type {AdminStats} from "~~/shared/types/admin"
import {formatBytes} from "~~/shared/utils/format"

definePageMeta({layout: "admin", middleware: "admin"})
useSeoMeta({title: "Admin dashboard"})
const {data, status, error, refresh} = await useFetch<AdminStats>("/api/admin/stats")
const cards = computed(() => data.value ? [
    {label: "Families", value: data.value.totals.families}, {label: "Users", value: data.value.totals.users},
    {label: "Premium families", value: data.value.totals.premiumFamilies}, {label: "Videos", value: data.value.totals.videos},
    {label: "Albums", value: data.value.totals.albums}, {label: "Storage used", value: formatBytes(data.value.totals.storageBytes)}, {label: "AI jobs", value: data.value.totals.aiJobs}
] : [])
const maxSignups = computed(() => Math.max(1, ...data.value?.dailySignups.map((d) => d.users + d.families) ?? []))
</script>

<template>
    <header class="mb-8 flex flex-wrap items-end justify-between gap-4"><div><p class="eyebrow">The big picture</p><h1 class="mt-2 text-4xl sm:text-5xl">Dashboard</h1><p class="mt-3 text-muted">A little perspective on your growing community.</p></div><span v-if="data" class="rounded-full border border-sage/25 bg-sage/10 px-3 py-2 text-xs font-semibold text-sage">Billing {{ data.billingEnabled ? 'enabled' : 'disabled' }}</span></header>
    <AdminRequestState :pending="status === 'pending'" :error="error" @retry="refresh">
        <template v-if="data">
            <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4"><article v-for="card in cards" :key="card.label" class="rounded-lg border border-ink/15 bg-surface-2 p-5"><p class="text-xs font-semibold text-muted">{{ card.label }}</p><p class="mt-3 font-serif text-3xl sm:text-4xl">{{ typeof card.value === 'number' ? card.value.toLocaleString('en') : card.value }}</p></article></div>
            <section class="mt-7 rounded-lg border border-ink/15 bg-surface-2 p-5 sm:p-7"><div class="flex flex-wrap justify-between gap-5"><div><h2 class="text-2xl">New beginnings</h2><p class="mt-1 text-sm text-muted">Daily signups · last 30 days · UTC</p></div><div class="flex gap-7 text-sm"><div><p class="text-xs text-muted">Last 7 days</p><p class="mt-1 font-semibold">{{ data.signups.last7Days.users }} users · {{ data.signups.last7Days.families }} families</p></div><div><p class="text-xs text-muted">Last 30 days</p><p class="mt-1 font-semibold">{{ data.signups.last30Days.users }} users · {{ data.signups.last30Days.families }} families</p></div></div></div>
                <div class="mt-7 flex h-44 items-end gap-1 border-b border-ink/15" role="img" aria-label="Daily user and family signups over the last 30 days"><div v-for="day in data.dailySignups" :key="day.date" class="flex h-full min-w-0 flex-1 flex-col justify-end" :title="`${day.date}: ${day.users} users, ${day.families} families`"><div class="bg-brand" :style="{height: `${day.users / maxSignups * 100}%`}" /><div class="bg-sage" :style="{height: `${day.families / maxSignups * 100}%`}" /><div v-if="!day.users && !day.families" class="h-px bg-ink/15" /></div></div>
                <div class="mt-3 flex justify-between text-xs text-muted"><span>{{ data.dailySignups[0]?.date }}</span><span>{{ data.dailySignups[29]?.date }}</span></div><div class="mt-5 flex gap-5 text-xs"><span class="flex items-center gap-2"><span class="h-2 w-2 bg-brand" />Users</span><span class="flex items-center gap-2"><span class="h-2 w-2 bg-sage" />Families</span></div>
                <details class="mt-4 text-sm"><summary class="min-h-11 cursor-pointer py-3 text-muted">View daily signup numbers</summary><ul class="grid gap-2 sm:grid-cols-2"><li v-for="day in data.dailySignups" :key="day.date">{{ day.date }}: {{ day.users }} users, {{ day.families }} families</li></ul></details>
            </section>
            <div class="mt-7 grid gap-5 xl:grid-cols-2"><section class="rounded-lg border border-ink/15 bg-surface-2 p-5 sm:p-7"><h2 class="text-2xl">Latest users</h2><ul class="mt-4 divide-y divide-ink/10"><li v-for="user in data.latestUsers" :key="user.id"><NuxtLink :to="`/admin/users/${user.id}`" class="flex min-h-16 items-center justify-between gap-3 py-3 hover:text-brand"><div class="min-w-0"><p class="font-semibold">{{ user.name }}</p><p class="truncate text-sm text-muted">{{ user.email || 'No email' }}</p></div><span aria-hidden="true">↗</span></NuxtLink></li></ul><p v-if="!data.latestUsers.length" class="py-6 text-muted">No users yet.</p></section><section class="rounded-lg border border-ink/15 bg-surface-2 p-5 sm:p-7"><h2 class="text-2xl">Latest families</h2><ul class="mt-4 divide-y divide-ink/10"><li v-for="family in data.latestFamilies" :key="family.id"><NuxtLink :to="`/admin/families/${family.id}`" class="flex min-h-16 items-center justify-between gap-3 py-3 hover:text-brand"><div><p class="font-semibold">{{ family.name }}</p><p class="text-sm text-muted">{{ family.memberCount }} members · {{ family.plan }}</p></div><span aria-hidden="true">↗</span></NuxtLink></li></ul><p v-if="!data.latestFamilies.length" class="py-6 text-muted">No families yet.</p></section></div>
        </template>
    </AdminRequestState>
</template>
