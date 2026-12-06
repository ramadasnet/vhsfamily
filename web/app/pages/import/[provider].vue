<script setup lang="ts">
import type {CitySuggestion, GooglePhotosPickedItem, GooglePhotosSessionDTO, ImportJobDTO} from "~~/shared/types"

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

// Imports run on the server; this page only shows their stored progress.
const {data: jobs, refresh: refreshJobs} = await useFetch<ImportJobDTO[]>(() => `/api/imports/${providerId.value}/jobs`, {default: () => []})
const activeJobs = computed(() => jobs.value.some((j) => !j.finishedAt))

const step = ref<"connect" | "pick" | "select">(provider.value.connected ? "pick" : "connect")
const session = ref<GooglePhotosSessionDTO | null>(null)
const items = ref<PickedItem[]>([])
const selected = ref<Set<string>>(new Set())
const target = ref<{albumId?: string; newAlbum?: {name: string; description?: string}}>({})
const fallbackCity = ref<CitySuggestion | null>(null)
const error = ref<string | null>(route.query.error === "denied" ? t("import.denied", {provider: provider.value?.label ?? ""}) : null)
const busy = ref(false)

let pollTimer: ReturnType<typeof setTimeout> | undefined
let jobsTimer: ReturnType<typeof setInterval> | undefined
let pickerWindow: Window | null = null

const selectedCount = computed(() => selected.value.size)
const selectedVideos = computed(() => items.value.filter((i) => selected.value.has(i.id) && i.mediaType === "video").length)
const targetValid = computed(() => !!target.value.albumId || !!target.value.newAlbum?.name)
const overLimit = computed(() => !isPremium.value && videosLeft.value !== null && selectedVideos.value > videosLeft.value)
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
    if (!list.length || !session.value) return
    busy.value = true
    error.value = null
    try {
        const job = await $fetch<ImportJobDTO>(`/api/imports/${providerId.value}/jobs`, {
            method: "POST",
            body: {sessionId: session.value.id, refs: list.map((i) => i.ref), albumId: target.value.albumId, newAlbum: target.value.albumId ? undefined : target.value.newAlbum, fallbackCity: fallbackCity.value?.token}
        })
        jobs.value = [job, ...jobs.value.filter((j) => j.id !== job.id)]
        // The session now belongs to the job (the server refreshes media URLs through it).
        session.value = null
        items.value = []
        selected.value = new Set()
        fallbackCity.value = null
        step.value = "pick"
    } catch (e) {
        error.value = errorMessage(e)
    } finally {
        busy.value = false
    }
}

async function retryJob(job: ImportJobDTO) {
    error.value = null
    try {
        const updated = await $fetch<ImportJobDTO>(`/api/imports/${providerId.value}/jobs/${job.id}/retry`, {method: "POST"})
        jobs.value = jobs.value.map((j) => (j.id === updated.id ? updated : j))
    } catch (e) {
        error.value = errorMessage(e)
    }
}

function finishedCount(job: ImportJobDTO) {
    return job.counts.done + job.counts.skipped + job.counts.failed
}
function jobTotal(job: ImportJobDTO) {
    return job.total
}
/** The server requests the cover when an import ends; only mention it while that is recent. */
function coverPending(job: ImportJobDTO) {
    return !!job.finishedAt && job.counts.done > 0 && Date.now() - job.finishedAt < 10 * 60_000
}

function reset() {
    clearTimeout(pollTimer)
    session.value = null
    items.value = []
    selected.value = new Set()
    step.value = "pick"
    error.value = null
}

function isNotConnected(e: unknown) {
    return (e as {data?: {data?: {code?: string}}})?.data?.data?.code === "not_connected"
}

// Refresh the progress while an import runs; refresh plan usage once it ends.
watch(activeJobs, (active, was) => {
    clearInterval(jobsTimer)
    if (active) jobsTimer = setInterval(() => void refreshJobs(), 4000)
    else if (was) void refreshMe()
}, {immediate: import.meta.client})
onMounted(() => {
    // Imports may have finished while the page was closed: plan usage (videos left) must be current.
    void refreshMe()
    if (activeJobs.value && !jobsTimer) jobsTimer = setInterval(() => void refreshJobs(), 4000)
})

onBeforeUnmount(() => {
    clearTimeout(pollTimer)
    clearInterval(jobsTimer)
})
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
                    {{ $t("import.noItems") }} <button type="button" class="text-ink underline" @click="reset">{{ $t("import.tryAgain") }}</button>.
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
                            <span v-if="item.mediaType === 'photo'" class="absolute right-2 top-2 rounded-sm bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">{{ $t("import.photo") }}</span>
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
                <ImportCityPicker v-model="fallbackCity" :disabled="busy" />
                <div v-if="overLimit" class="rounded-sm border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-800">
                    {{ $t("import.overLimit", {left: videosLeft}) }}
                    <NuxtLink to="/billing" class="font-semibold underline">{{ $t("common.goPremium") }}</NuxtLink>
                </div>
                <button type="button" class="w-full rounded-sm bg-brand text-white py-3 font-bold transition hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-40" :disabled="!canImport" @click="startImport">
                    {{ busy ? $t("import.starting") : $t("import.start", {count: selectedCount}) }}
                </button>
                <p class="text-xs text-muted">{{ $t("import.backgroundNote") }}</p>
            </aside>
        </div>

        <!-- Imports (server state) -->
        <section v-if="jobs.length" class="mt-8">
            <h2 class="mb-3 text-sm font-bold uppercase tracking-wider text-muted">{{ $t("import.jobsTitle") }}</h2>
            <ul class="space-y-3">
                <li v-for="job in jobs" :key="job.id" class="rounded-md border border-ink/15 bg-surface-2 p-4">
                    <div class="flex flex-wrap items-center gap-3">
                        <span v-if="!job.finishedAt" class="h-6 w-6 shrink-0 animate-spin rounded-full border-[3px] border-ink/20 border-t-brand" />
                        <svg v-else class="h-6 w-6 shrink-0" :class="job.counts.failed ? 'text-amber-800' : 'text-emerald-800'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <circle cx="12" cy="12" r="9" />
                            <path v-if="job.counts.failed" d="M12 7v6m0 3v.5" />
                            <path v-else d="M8 12l3 3 5-6" />
                        </svg>
                        <div class="min-w-0 flex-1">
                            <p class="break-words font-semibold">{{ $t("import.jobTitle", {album: job.albumName}) }}</p>
                            <p class="text-xs text-muted">
                                {{ date(job.createdAt) }} ·
                                <template v-if="!job.finishedAt">{{ $t("import.jobProgress", {done: finishedCount(job), total: jobTotal(job)}) }}</template>
                                <template v-else>{{ $t("import.imported", {count: job.counts.done}) }}</template>
                                <template v-if="job.counts.skipped"> · {{ $t("import.skipped", {count: job.counts.skipped}) }}</template>
                                <template v-if="job.counts.failed"> · {{ $t("import.failed", {count: job.counts.failed}) }}</template>
                            </p>
                        </div>
                        <NuxtLink :to="`/albums/${job.albumId}`" class="shrink-0 rounded-sm bg-ink/5 px-3 py-1.5 text-xs font-semibold">{{ $t("import.openAlbum") }}</NuxtLink>
                    </div>
                    <div class="mt-3 h-1.5 w-full overflow-hidden rounded bg-ink/5">
                        <div class="h-full bg-brand transition-all" :style="{width: `${jobTotal(job) ? Math.round((finishedCount(job) / jobTotal(job)) * 100) : 0}%`}" />
                    </div>
                    <p v-if="coverPending(job)" class="mt-2 text-xs text-muted">{{ $t("import.coverNote") }}</p>
                    <ul v-if="job.counts.failed || !job.finishedAt" class="mt-3 max-h-48 space-y-1 overflow-y-auto text-xs">
                        <li v-for="item in job.items" :key="item.id" class="flex flex-wrap gap-x-2">
                            <span class="break-all font-semibold">{{ item.filename }}</span>
                            <span :class="item.status === 'failed' ? 'text-red-800' : 'text-muted'">{{ $t(`import.status.${item.status}`) }}<template v-if="item.error">: {{ item.error }}</template></span>
                        </li>
                    </ul>
                    <button v-if="job.finishedAt && job.counts.failed" type="button" class="mt-3 rounded-sm bg-ink/5 px-3 py-1.5 text-xs font-semibold hover:bg-ink/10" @click="retryJob(job)">
                        {{ $t("import.retryFailed") }}
                    </button>
                </li>
            </ul>
        </section>

        <p class="mt-8 text-xs text-muted">
            {{ $t("import.footnote", {provider: provider?.label}) }}
        </p>
    </div>
</template>
