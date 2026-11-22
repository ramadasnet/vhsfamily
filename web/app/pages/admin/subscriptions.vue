<script setup lang="ts">
import type {AdminSubscriptions} from "~~/shared/types/admin"
import {formatDate} from "~~/shared/utils/format"

definePageMeta({layout: "admin", middleware: "admin"})
useSeoMeta({title: "Admin · Subscriptions"})
const {query, update} = useAdminFilters()
const {data, status, error, refresh} = await useFetch<AdminSubscriptions>("/api/admin/subscriptions", {query})
</script>

<template>
    <header class="mb-8"><p class="eyebrow">Billing overview</p><h1 class="mt-2 text-4xl sm:text-5xl">Subscriptions</h1><p class="mt-3 text-muted">Stored plans and billing connections, in one place.</p></header>
    <AdminRequestState :pending="status === 'pending'" :error="error" @retry="refresh"><template v-if="data">
        <div v-if="data.premiumPromoActive" class="mb-4 rounded-lg border border-sage/25 bg-sage/10 p-5 text-sm text-sage"><h2 class="text-xl">A premium welcome for everyone</h2><p class="mt-2">The launch promotion is active until {{ formatDate(data.promoEndsAt - 1, {year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC'}) }} (UTC). Effective plans may differ from stored plans.</p></div>
        <p v-if="!data.billingEnabled" class="mb-6 rounded-lg border border-brand/20 bg-brand/5 p-5 text-sm" role="status">Billing is disabled. Stored plans are shown below, but payments are not currently enabled.</p>
        <div v-if="!data.items.length" class="rounded-lg border border-ink/15 bg-surface-2 p-10 text-center"><h2 class="text-2xl">No subscriptions yet</h2><p class="mt-2 text-muted">Premium families and families connected to billing will appear here.</p></div>
        <div v-else class="grid gap-4 xl:grid-cols-2"><article v-for="family in data.items" :key="family.id" class="min-w-0 rounded-lg border border-ink/15 bg-surface-2 p-6"><NuxtLink :to="`/admin/families/${family.id}`" class="flex min-h-11 items-center font-serif text-2xl text-brand">{{ family.name }} ↗</NuxtLink><p class="mt-1 break-all text-sm text-muted">{{ family.ownerEmail || 'No owner email' }}</p><dl class="mt-5 grid grid-cols-2 gap-4 text-sm"><div><dt class="text-xs text-muted">Stored plan</dt><dd class="mt-1 capitalize">{{ family.plan }}</dd></div><div><dt class="text-xs text-muted">Effective plan</dt><dd class="mt-1 capitalize">{{ family.effectivePlan }}</dd></div><div class="col-span-2"><dt class="text-xs text-muted">Billing customer</dt><dd class="mt-1 break-all font-mono text-xs">{{ family.billingCustomerId || 'Not connected' }}</dd></div><div class="col-span-2"><dt class="text-xs text-muted">Billing subscription</dt><dd class="mt-1 break-all font-mono text-xs">{{ family.billingSubscriptionId || 'Not connected' }}</dd></div></dl></article></div>
        <AdminPagination :page="data.page" :page-size="data.pageSize" :total="data.total" @change="update({page: $event})" />
    </template></AdminRequestState>
</template>
