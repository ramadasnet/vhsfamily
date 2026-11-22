<script setup lang="ts">
import type {GooglePhotosPickedItem, GooglePhotosSessionDTO, VideoDTO} from "~~/shared/types"

interface ProviderInfo {
    id: string
    label: string
    connected: boolean
    connectUrl: string
}
type PickedItem = GooglePhotosPickedItem & {alreadyImported: boolean}

const {t, date} = useI18n()
const route = useRoute()
const providerId = computed(() => String(route.params.provider).replace("-", "_"))

const {data: providers, refresh: refreshProviders} = await useFetch<ProviderInfo[]>("/api/imports/providers", {default: () => []})
const provider = computed(() => providers.value.find((p) => p.id === providerId.value) ?? null)
if (!provider.value) throw createError({statusCode: 404, statusMessage: "Unknown import provider", fatal: true})

useSeoMeta({title: () => t("import.title", {provider: provider.value?.label ?? ""})})

const {videosLeft, isPremium, refresh: refreshMe} = useMe()

const step = ref<"connect" | "pick" | "select" | "importing" | "done">(provider.value.connected ? "pick" : "connect")
const session = ref<GooglePhotosSessionDTO | null>(null)
const items = ref<PickedItem[]>([])
const selected = ref<Set<string>>(new Set())
const target = ref<{albumId?: string; newAlbum?: {name: string; description?: string}}>({})
const error = ref<string | null>(route.query.error === "denied" ? t("import.denied", {provider: provider.value?.label ?? ""}) : null)
const busy = ref(false)
const progress = ref<{done: number; total: number; current: string | null; failures: string[]}>({done: 0, total: 0, current: null, failures: []})
const result = ref<{albumId: string | null; imported: VideoDTO[]}>({albumId: null, imported: []})

let pollTimer: ReturnType<typeof setTimeout> | undefined
let pickerWindow: Window | null = null

const selectedCount = computed(() => selected.value.size)
const targetValid = computed(() => !!target.value.albumId || !!target.value.newAlbum?.name)
const overLimit = computed(() => !isPremium.value && videosLeft.value !== null && selectedCount.value > videosLeft.value)
const canImport = computed(() => selectedCount.value > 0 && targetValid.value && !overLimit.value && !busy.value)

async function openPicker() {
    error.value = null
    busy.value = true
    try {
        session.value = await $fetch<GooglePhotosSessionDTO>(`/api/imports/${providerId.value}/sessions`, {method: "POST"})
        // `/autoclose` closes the Google Photos tab once the user is done.
        pickerWindow = window.open(`${session.value.pickerUri}/autoclose`, "_blank", "noopener")
        step.value = "pick"
        schedulePoll(session.value.pollIntervalMs)
    } catch (e) {
        if (isNotConnected(e)) {
            step.value = "connect"
            await refreshProviders()
        } else {
            error.value = errorMessage(e)
        }
    } finally {
        busy.value = false
    }
}

function schedulePoll(ms: number) {
    clearTimeout(pollTimer)
    pollTimer = setTimeout(poll, ms)
}

async function poll() {
    if (!session.value) return
    try {
        const s = await $fetch<GooglePhotosSessionDTO>(`/api/imports/${providerId.value}/sessions/${session.value.id}`)
        session.value = s
        if (s.mediaItemsSet) {
            await loadItems()
            return
        }
        schedulePoll(s.pollIntervalMs)
    } catch (e) {
        error.value = errorMessage(e)
    }
}

async function loadItems() {
    if (!session.value) return
    busy.value = true
    try {
        items.value = await $fetch<PickedItem[]>(`/api/imports/${providerId.value}/sessions/${session.value.id}/items`)
        selected.value = new Set(items.value.filter((i) => !i.alreadyImported).map((i) => i.id))
        step.value = "select"
        pickerWindow?.close()
    } catch (e) {
        error.value = errorMessage(e)
    } finally {
        busy.value = false
    }
}

function toggle(id: string) {
    const next = new Set(selected.value)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    selected.value = next
}
function selectAll(on: boolean) {
    selected.value = on ? new Set(items.value.filter((i) => !i.alreadyImported).map((i) => i.id)) : new Set()
}

async function startImport() {
    const list = items.value.filter((i) => selected.value.has(i.id))
    if (!list.length) return
    step.value = "importing"
    busy.value = true
    error.value = null
    progress.value = {done: 0, total: list.length, current: null, failures: []}
    result.value = {albumId: target.value.albumId ?? null, imported: []}

    for (const item of list) {
        progress.value.current = item.filename
        try {
            const res = await $fetch<{video: VideoDTO; skipped: boolean; albumId?: string}>(`/api/imports/${providerId.value}/import`, {
                method: "POST",
                body: {
                    ref: item.ref,
                    title: titleFromFilename(item.filename),
                    albumId: result.value.albumId ?? target.value.albumId,
                    newAlbum: result.value.albumId ? undefined : target.value.newAlbum
                }
            })
            result.value.albumId = res.albumId ?? res.video.albumId
            if (!res.skipped) result.value.imported.push(res.video)
        } catch (e) {
            progress.value.failures.push(`${item.filename}: ${errorMessage(e)}`)
            if (isLimitError(e)) break
        } finally {
            progress.value.done++
        }
    }

    progress.value.current = null
    busy.value = false
    step.value = "done"
    await refreshMe()
    if (result.value.albumId && result.value.imported.length) {
        // `auto` limits the cover to the included allowance so credits are never spent silently.
        $fetch(`/api/albums/${result.value.albumId}/cover`, {method: "POST", body: {auto: true}}).catch(() => {})
    }
}

function reset() {
    session.value = null
    items.value = []
    selected.value = new Set()
    step.value = "pick"
    error.value = null
}

function isNotConnected(e: unknown) {
    return (e as {data?: {data?: {code?: string}}})?.data?.data?.code === "not_connected"
}
function isLimitError(e: unknown) {
    const code = (e as {data?: {data?: {code?: string}}})?.data?.data?.code
    return code === "limit_videos" || code === "limit_albums"
}

onBeforeUnmount(() => clearTimeout(pollTimer))
</script>

<template>
    <div class="mx-auto max-w-5xl px-4 pb-20 pt-8 md:px-8">
        <div class="mb-6">
            <h1 class="text-3xl font-black md:text-4xl">{{ $t("import.title", {provider: provider?.label}) }}</h1>
            <p class="mt-1 text-sm text-muted">
                {{ $t("import.subtitle", {provider: provider?.label}) }}
            </p>
        </div>

        <p v-if="error" class="mb-4 rounded-sm border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-800">{{ error }}</p>

        <!-- Step: connect -->
        <section v-if="step === 'connect'" class="rounded-md border border-ink/15 bg-surface-2 p-8 text-center">
            <p class="text-lg font-semibold">{{ $t("import.connectTitle", {provider: provider?.label}) }}</p>
            <p class="mx-auto mt-2 max-w-md text-sm text-muted">
                {{ $t("import.connectText") }}
            </p>
            <a :href="provider?.connectUrl" class="mt-6 inline-block rounded-sm bg-brand px-6 py-2.5 font-bold text-white transition hover:bg-brand-dark">
                {{ $t("import.connect", {provider: provider?.label}) }}
            </a>
        </section>

        <!-- Step: pick -->
        <section v-else-if="step === 'pick'" class="rounded-md border border-ink/15 bg-surface-2 p-8 text-center">
            <template v-if="!session">
                <p class="text-lg font-semibold">{{ $t("import.pickTitle", {provider: provider?.label}) }}</p>
                <p class="mx-auto mt-2 max-w-md text-sm text-muted">
                    {{ $t("import.pickText", {provider: provider?.label}) }}
                </p>
                <button type="button" class="mt-6 rounded-sm bg-brand px-6 py-2.5 font-bold text-white transition hover:bg-brand-dark disabled:opacity-50" :disabled="busy" @click="openPicker">
                    {{ busy ? $t("import.opening") : $t("import.open", {provider: provider?.label}) }}
                </button>
            </template>
            <template v-else>
                <span class="mx-auto block h-10 w-10 animate-spin rounded-full border-4 border-ink/20 border-t-brand" />
                <p class="mt-4 text-lg font-semibold">{{ $t("import.waitingTitle") }}</p>
                <p class="mt-1 text-sm text-muted">{{ $t("import.waitingText", {provider: provider?.label}) }}</p>
                <div class="mt-5 flex justify-center gap-3 text-sm">
                    <a :href="`${session.pickerUri}/autoclose`" target="_blank" rel="noopener" class="rounded-sm bg-ink/5 px-4 py-2 font-semibold hover:bg-ink/5">{{ $t("import.reopenPicker") }}</a>
                    <button type="button" class="rounded-sm px-4 py-2 font-semibold text-muted hover:text-ink" @click="reset">{{ $t("common.cancel") }}</button>
                </div>
            </template>
        </section>

        <!-- Step: select -->
        <div v-else-if="step === 'select'" class="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div>
                <div class="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <p class="text-muted">{{ $t("import.picked", {picked: items.length, selected: selectedCount}) }}</p>
                    <div class="flex flex-wrap gap-3">
                        <button type="button" class="font-semibold text-muted hover:text-ink" @click="selectAll(true)">{{ $t("import.selectAll") }}</button>
                        <button type="button" class="font-semibold text-muted hover:text-ink" @click="selectAll(false)">{{ $t("import.none") }}</button>
                        <button type="button" class="font-semibold text-muted hover:text-ink" @click="reset">{{ $t("import.pickAgain") }}</button>
                    </div>
                </div>
                <div v-if="!items.length" class="rounded-md border border-dashed border-ink/15 p-10 text-center text-muted">
                    {{ $t("import.noVideos") }} <button type="button" class="text-ink underline" @click="reset">{{ $t("import.tryAgain") }}</button>.
                </div>
                <ul v-else class="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <li v-for="item in items" :key="item.id">
                        <button
                            type="button"
                            class="group relative block w-full overflow-hidden rounded-sm border-2 text-left transition"
                            :class="[selected.has(item.id) ? 'border-brand' : 'border-transparent', item.alreadyImported ? 'opacity-50' : '']"
                            :disabled="item.alreadyImported"
                            @click="toggle(item.id)"
                        >
                            <div class="aspect-video bg-surface-3">
                                <img v-if="item.thumbnailUrl" :src="item.thumbnailUrl" alt="" loading="lazy" class="h-full w-full object-cover" />
                            </div>
                            <div class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent p-2 text-white">
                                <p class="truncate text-xs font-semibold">{{ titleFromFilename(item.filename) }}</p>
                                <p class="text-[10px] text-white/70">
                                    {{ date(item.createTime) }}<span v-if="item.alreadyImported"> · {{ $t("import.alreadyImported") }}</span>
                                </p>
                            </div>
                            <span class="absolute left-2 top-2 flex h-5 w-5 items-center justify-center rounded-full border-2 text-[10px] font-black" :class="selected.has(item.id) ? 'border-brand bg-brand text-white' : 'border-ink/70 bg-surface-2'">
                                <svg v-if="selected.has(item.id)" class="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4"><path d="M5 12l5 5L20 7" /></svg>
                            </span>
                        </button>
                    </li>
                </ul>
            </div>

            <aside class="space-y-4 lg:sticky lg:top-24 lg:self-start">
                <div class="rounded-md border border-ink/15 bg-surface-2 p-4">
                    <h2 class="mb-3 text-sm font-bold uppercase tracking-wider text-muted">{{ $t("import.importInto") }}</h2>
                    <AlbumPicker v-model="target" />
                </div>
                <div v-if="overLimit" class="rounded-sm border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-800">
                    {{ $t("import.overLimit", {left: videosLeft}) }}
                    <NuxtLink to="/family#plan" class="font-semibold underline">{{ $t("common.goPremium") }}</NuxtLink>
                </div>
                <button type="button" class="w-full rounded-sm bg-brand text-white py-3 font-bold transition hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-40" :disabled="!canImport" @click="startImport">
                    {{ $t("import.start", {count: selectedCount}) }}
                </button>
            </aside>
        </div>

        <!-- Step: importing / done -->
        <section v-else class="rounded-md border border-ink/15 bg-surface-2 p-8">
            <div class="flex items-center gap-4">
                <span v-if="step === 'importing'" class="h-10 w-10 shrink-0 animate-spin rounded-full border-4 border-ink/20 border-t-brand" />
                <svg v-else class="h-10 w-10 shrink-0 text-emerald-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M8 12l3 3 5-6" />
                </svg>
                <div>
                    <p class="text-lg font-semibold">
                        <template v-if="step === 'importing'">{{ $t("import.importing", {done: progress.done + 1, total: progress.total}) }}</template>
                        <template v-else>{{ $t("import.imported", {count: result.imported.length}) }}</template>
                    </p>
                    <p v-if="progress.current" class="truncate text-sm text-muted">{{ progress.current }}</p>
                    <p v-else-if="step === 'done' && result.imported.length" class="text-sm text-muted">{{ $t("import.coverNote") }}</p>
                </div>
            </div>
            <div class="mt-4 h-1.5 w-full overflow-hidden rounded bg-ink/5">
                <div class="h-full bg-brand text-white transition-all" :style="{width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%`}" />
            </div>
            <ul v-if="progress.failures.length" class="mt-4 space-y-1 text-sm text-red-800">
                <li v-for="(f, i) in progress.failures" :key="i">{{ f }}</li>
            </ul>
            <div v-if="step === 'done'" class="mt-6 flex flex-wrap gap-2">
                <NuxtLink v-if="result.albumId" :to="`/albums/${result.albumId}`" class="rounded-sm bg-brand px-4 py-2 text-sm font-bold text-white">{{ $t("import.openAlbum") }}</NuxtLink>
                <button type="button" class="rounded-sm bg-ink/5 px-4 py-2 text-sm font-semibold hover:bg-ink/5" @click="reset">{{ $t("import.importMore") }}</button>
            </div>
        </section>

        <p class="mt-8 text-xs text-muted">
            {{ $t("import.footnote", {provider: provider?.label}) }}
        </p>
    </div>
</template>
