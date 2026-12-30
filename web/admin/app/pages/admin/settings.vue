<script setup lang="ts">
import type {AdminSettingGroup, AdminSettingItem, AdminSettings} from "~~/shared/types/admin"

type SettingsFilter = "all" | "customized" | "secrets" | "unset"

definePageMeta({layout: "admin", middleware: "admin"})
useSeoMeta({title: "Admin · Settings"})

const {data, status, error, refresh} = await useFetch<AdminSettings>("/api/admin/settings")
const search = ref("")
const filter = ref<SettingsFilter>("all")

const filterOptions: {id: SettingsFilter; label: string}[] = [
    {id: "all", label: "All"},
    {id: "customized", label: "Customized"},
    {id: "secrets", label: "Secrets"},
    {id: "unset", label: "Not set"}
]

function matchesFilter(item: AdminSettingItem): boolean {
    if (filter.value === "customized") return !item.isDefault
    if (filter.value === "secrets") return item.secret
    if (filter.value === "unset") return !item.configured
    return true
}

function displayValue(item: AdminSettingItem): string {
    if (item.secret) return item.configured ? "Configured" : "Not set"
    if (item.type === "boolean") return item.value ? "Enabled" : "Disabled"
    if (item.type === "string" && item.value === "") return "Not set"
    return String(item.value ?? "")
}

function matchesSearch(item: AdminSettingItem, group: AdminSettingGroup, term: string): boolean {
    if (!term) return true
    const haystack = [
        group.title,
        item.label,
        item.envKey,
        item.key,
        displayValue(item),
        item.secret ? "" : String(item.value ?? ""),
        item.effectiveValue ?? ""
    ].join(" ").toLowerCase()
    return haystack.includes(term)
}

const filteredGroups = computed(() => {
    if (!data.value) return []
    const term = search.value.trim().toLowerCase()
    return data.value.groups
        .map((group) => ({...group, items: group.items.filter((item) => matchesFilter(item) && matchesSearch(item, group, term))}))
        .filter((group) => group.items.length > 0)
})

const shownCount = computed(() => filteredGroups.value.reduce((sum, group) => sum + group.items.length, 0))

function resetFilters() {
    search.value = ""
    filter.value = "all"
}

function formatDefault(value: string | number | boolean): string {
    if (typeof value === "boolean") return value ? "Enabled" : "Disabled"
    return String(value)
}

function isPositiveStatus(text: string): boolean {
    return !/^(disabled|inactive|none active|not configured|off: .+)$/i.test(text)
}
</script>

<template>
    <header class="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
            <p class="eyebrow">Configuration</p>
            <h1 class="mt-2 text-4xl sm:text-5xl">Settings</h1>
            <p class="mt-3 text-muted">Active backend settings in read-only mode. Change values in Infisical or <code class="font-mono text-xs text-ink">settings.json</code>.</p>
        </div>
        <span
            v-if="data"
            class="rounded-full border px-3 py-2 text-xs font-semibold"
            :class="data.source === 'infisical' ? 'border-sage/25 bg-sage/10 text-sage' : 'border-ink/15 bg-surface-2 text-muted'"
        >
            {{ data.source === 'infisical' ? `Infisical · ${data.infisical.environment}` : 'Environment & defaults' }}
        </span>
    </header>

    <AdminRequestState :pending="status === 'pending'" :error="error" @retry="refresh">
        <template v-if="data">
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <article class="rounded-lg border border-ink/15 bg-surface-2 p-5">
                    <p class="text-xs font-semibold text-muted">Source</p>
                    <p class="mt-2 font-serif text-2xl sm:text-3xl">{{ data.source === 'infisical' ? 'Infisical' : 'Environment' }}</p>
                    <p class="mt-1 break-all text-xs text-muted">
                        {{ data.source === 'infisical' ? `${data.infisical.environment} · ${data.infisical.secretPath}` : 'Loaded from environment and defaults' }}
                    </p>
                </article>
                <article class="rounded-lg border border-ink/15 bg-surface-2 p-5">
                    <p class="text-xs font-semibold text-muted">Customized</p>
                    <p class="mt-2 font-serif text-2xl sm:text-3xl">{{ data.summary.customized }} <span class="font-sans text-base font-normal text-muted">of {{ data.summary.total }}</span></p>
                    <p class="mt-1 text-xs text-muted">Overrides and configured secrets</p>
                </article>
                <article class="rounded-lg border border-ink/15 bg-surface-2 p-5">
                    <p class="text-xs font-semibold text-muted">Secrets configured</p>
                    <p class="mt-2 font-serif text-2xl sm:text-3xl">{{ data.summary.secretsConfigured }} <span class="font-sans text-base font-normal text-muted">of {{ data.summary.secretsTotal }}</span></p>
                    <p class="mt-1 text-xs text-muted">Secret values are never displayed</p>
                </article>
            </div>

            <div class="mt-7 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                <label class="block w-full md:max-w-md text-xs font-semibold text-muted">
                    Search settings
                    <input
                        v-model="search"
                        type="search"
                        placeholder="Label, VHS_ key, section or value"
                        class="mt-2 min-h-11 w-full rounded-md border border-ink/20 bg-surface-2 px-4 text-sm text-ink"
                    />
                </label>
                <div class="flex flex-wrap gap-2" role="group" aria-label="Filter settings">
                    <button
                        v-for="option in filterOptions"
                        :key="option.id"
                        type="button"
                        class="min-h-11 rounded-md border px-4 text-xs font-semibold transition"
                        :class="filter === option.id ? 'border-brand bg-brand/10 text-brand' : 'border-ink/15 bg-surface-2 text-muted hover:bg-surface-3/50 hover:text-ink'"
                        :aria-pressed="filter === option.id"
                        @click="filter = option.id"
                    >
                        {{ option.label }}
                    </button>
                </div>
            </div>

            <p v-if="search || filter !== 'all'" class="mt-3 text-xs text-muted" role="status" aria-live="polite">
                Showing {{ shownCount }} of {{ data.summary.total }} settings.
            </p>

            <div v-if="!filteredGroups.length" class="mt-6 rounded-lg border border-ink/15 bg-surface-2 p-10 text-center">
                <h2 class="text-2xl">No matching settings</h2>
                <p class="mt-2 text-muted">Try a different search term or filter.</p>
                <button type="button" class="button-secondary mt-5" @click="resetFilters">Reset filters</button>
            </div>

            <div v-else class="mt-6 space-y-6">
                <section v-for="group in filteredGroups" :key="group.id" class="overflow-hidden rounded-lg border border-ink/15 bg-surface-2">
                    <div class="flex flex-wrap items-start justify-between gap-3 px-5 py-5 sm:px-7">
                        <div class="min-w-0">
                            <h2 class="text-2xl">{{ group.title }}</h2>
                            <p class="mt-1 text-sm text-muted">{{ group.description }}</p>
                        </div>
                        <span
                            v-if="group.status"
                            class="shrink-0 rounded-full border px-3 py-1 text-xs font-semibold"
                            :class="isPositiveStatus(group.status) ? 'border-sage/25 bg-sage/10 text-sage' : 'border-ink/15 bg-surface text-muted'"
                        >
                            {{ group.status }}
                        </span>
                    </div>

                    <dl class="divide-y divide-ink/10 border-t border-ink/10">
                        <div
                            v-for="item in group.items"
                            :key="item.key"
                            class="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6 sm:px-7"
                        >
                            <dt class="min-w-0">
                                <div class="flex flex-wrap items-center gap-2">
                                    <span class="text-sm font-semibold text-ink">{{ item.label }}</span>
                                    <span v-if="item.secret" class="rounded-full border border-ink/15 bg-surface px-2 py-0.5 text-[11px] font-semibold text-muted">Secret</span>
                                    <span v-else-if="!item.isDefault" class="rounded-full border border-sage/25 bg-sage/10 px-2 py-0.5 text-[11px] font-semibold text-sage">Custom</span>
                                </div>
                                <p class="mt-1 break-all font-mono text-xs text-muted">{{ item.envKey }}</p>
                            </dt>

                            <dd class="min-w-0 sm:max-w-[52%] sm:text-right">
                                <template v-if="item.secret">
                                    <span
                                        class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold"
                                        :class="item.configured ? 'border-sage/25 bg-sage/10 text-sage' : 'border-ink/15 bg-surface text-muted'"
                                    >
                                        <span class="h-1.5 w-1.5 rounded-full" :class="item.configured ? 'bg-sage' : 'bg-ink/30'" aria-hidden="true" />
                                        {{ item.configured ? 'Configured' : 'Not set' }}
                                    </span>
                                </template>
                                <template v-else-if="item.type === 'boolean'">
                                    <span
                                        class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold"
                                        :class="item.value ? 'border-sage/25 bg-sage/10 text-sage' : 'border-ink/15 bg-surface text-muted'"
                                    >
                                        <span class="h-1.5 w-1.5 rounded-full" :class="item.value ? 'bg-sage' : 'bg-ink/30'" aria-hidden="true" />
                                        {{ item.value ? 'Enabled' : 'Disabled' }}
                                    </span>
                                </template>
                                <template v-else-if="item.type === 'number'">
                                    <span class="font-mono text-sm text-ink">{{ item.value }}</span>
                                </template>
                                <template v-else>
                                    <span v-if="item.value !== ''" class="break-all font-mono text-xs text-ink sm:text-sm">{{ item.value }}</span>
                                    <span v-else class="text-sm text-muted">Not set</span>
                                </template>

                                <p v-if="item.effectiveValue" class="mt-1 break-all text-xs text-muted">
                                    Effective: <span class="font-mono text-ink/80">{{ item.effectiveValue }}</span>
                                </p>
                                <p v-else-if="!item.secret && !item.isDefault && item.defaultValue !== '' && item.defaultValue !== null" class="mt-1 break-all text-xs text-muted">
                                    Default: <span class="font-mono">{{ formatDefault(item.defaultValue) }}</span>
                                </p>
                            </dd>
                        </div>
                    </dl>
                </section>
            </div>
        </template>
    </AdminRequestState>
</template>
