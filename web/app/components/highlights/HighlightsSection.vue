<script setup lang="ts">
import type {AlbumHighlightsResponse, HighlightDTO, VideoDTO} from "~~/shared/types"

/** Films of an album made in the cloud. Shows nothing while this server doesn't make them and there are none left. */
const props = defineProps<{albumId: string; media: VideoDTO[]}>()
const emit = defineEmits<{saved: []}>()

const {t, date} = useI18n()
const problem = useHighlightProblem()
const url = `/api/albums/${props.albumId}/highlights`
const {data, error} = await useFetch<AlbumHighlightsResponse>(url)
/** The last look at the films failed; what is shown is what was known before. */
const stale = ref(!!error.value)
/** A film was started, and the list doesn't show it yet. */
const starting = ref(false)
async function refresh() {
    try {
        data.value = await $fetch<AlbumHighlightsResponse>(url)
        stale.value = starting.value = false
    } catch {
        stale.value = true
    }
}

const cloud = computed(() => data.value?.cloud)
/** Films there is something to do with. A failed one only matters until the next. */
const films = computed(() => (data.value?.films ?? []).filter((film, index) => isMakingHighlight(film) || film.state === "ready" || film.state === "failed" && !index))
const making = computed(() => films.value.some(isMakingHighlight))
const hasMedia = computed(() => props.media.some((item) => item.source !== "highlights"))
const nextMonth = computed(() => {
    const today = new Date()
    return date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1), {day: "numeric", month: "long", timeZone: "UTC"})
})

// --- progress ----------------------------------------------------------------
// The film is made on the server; this only looks how far it is.
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => (timer = setInterval(() => (making.value || stale.value) && refresh(), 5000)))
onBeforeUnmount(() => clearInterval(timer))

// --- actions -----------------------------------------------------------------
const form = ref<{film: HighlightDTO | null} | null>(null)
const pending = ref(false)
const message = ref<string | null>(null)
const notice = ref<string | null>(null)
const savedVideoId = ref<string | null>(null)

/** True when it worked. */
async function act(request: () => Promise<unknown>) {
    if (pending.value) return false
    pending.value = true
    message.value = notice.value = savedVideoId.value = null
    try {
        await request()
        return true
    } catch (reason) {
        message.value = problem(reason)
        return false
    } finally {
        await refresh()
        pending.value = false
    }
}
const stop = (film: HighlightDTO) => act(() => $fetch(`/api/highlights/${film.id}/cancel`, {method: "POST"}))
const save = (film: HighlightDTO) => act(async () => {
    savedVideoId.value = (await $fetch<VideoDTO>(`/api/highlights/${film.id}/save`, {method: "POST"})).id
    notice.value = t("highlights.saved")
    emit("saved")
})
function remove(film: HighlightDTO) {
    if (film.state === "ready" && !confirm(t("highlights.deleteConfirm"))) return
    return act(() => $fetch(`/api/highlights/${film.id}`, {method: "DELETE"}))
}
function open(film: HighlightDTO | null) {
    message.value = notice.value = savedVideoId.value = null
    form.value = {film}
}
async function started() {
    form.value = null
    starting.value = true
    await refresh()
}

// --- privacy choices ---------------------------------------------------------
const choosing = ref(false)
const people = ref(false)
const ai = ref(false)
function openChoices() {
    message.value = notice.value = savedVideoId.value = null
    // Older wording has to be read and agreed to again.
    people.value = cloud.value!.consent.given
    ai.value = cloud.value!.consent.ai
    choosing.value = true
}
async function choose(withdraw: boolean) {
    const done = await act(async () => {
        if (withdraw) await $fetch("/api/highlights/consent", {method: "DELETE"})
        else await $fetch("/api/highlights/consent", {method: "PUT", body: {version: cloud.value!.consent.version, ai: ai.value}})
        notice.value = t(withdraw ? "highlights.consent.withdrawn" : "highlights.consent.updated")
    })
    if (done) choosing.value = false
}
</script>

<template>
    <section v-if="cloud && (cloud.available || cloud.needsPremium || cloud.consent.stored || films.length)" class="px-4 pt-6 md:px-12" aria-labelledby="highlights-heading">
        <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <div class="min-w-0 max-w-2xl">
                <h2 id="highlights-heading" class="text-xl font-bold">{{ $t("highlights.title") }}</h2>
                <p v-if="cloud.available" class="mt-1 text-sm text-muted">
                    <template v-if="!hasMedia">{{ $t("highlights.empty") }}</template>
                    <template v-else-if="cloud.filmsLeft">{{ $t("highlights.text") }} {{ $t("highlights.left", {count: cloud.filmsLeft}) }}</template>
                    <template v-else-if="making">{{ $t("highlights.text") }}</template>
                    <template v-else>{{ $t("highlights.noneLeft", {count: cloud.limits.films, date: nextMonth}) }}</template>
                    {{ " " }}
                    <button v-if="cloud.consent.stored" type="button" class="font-semibold text-ink underline" @click="openChoices">{{ $t("highlights.privacyChoices") }}</button>
                </p>
                <p v-else-if="cloud.needsPremium" class="mt-1 text-sm text-muted">
                    {{ $t("highlights.needsPremium") }}
                    <NuxtLink to="/billing" class="font-semibold text-ink underline">{{ $t("common.goPremium") }}</NuxtLink>
                </p>
                <!-- Films can't be made now, but consent given before can still be taken back. -->
                <button v-if="!cloud.available && cloud.consent.stored" type="button" class="min-h-11 text-sm font-semibold underline" :disabled="pending" @click="choose(true)">{{ $t("highlights.consent.withdraw") }}</button>
            </div>
            <button v-if="cloud.available && !starting && cloud.filmsLeft && !making" type="button" class="button-primary disabled:opacity-50" :disabled="!hasMedia || pending" @click="open(null)">{{ $t("highlights.make") }}</button>
        </div>

        <p v-if="message && !choosing" class="mt-3 rounded-sm border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-800" role="alert">{{ message }}</p>
        <p v-if="notice" class="mt-3 text-sm font-semibold text-sage" role="status">
            {{ notice }}
            <NuxtLink v-if="savedVideoId" :to="`/watch/${savedVideoId}`" class="underline">{{ $t("highlights.watch") }}</NuxtLink>
        </p>
        <p v-if="stale && (making || starting)" class="mt-3 text-sm text-muted" role="status">{{ $t("highlights.updateFailed") }}</p>

        <div v-if="films.length" class="mt-4 space-y-4">
            <HighlightsFilm v-for="film in films" :key="film.id" :film="film" :changeable="cloud.available && !making" :pending="pending" @stop="stop(film)" @save="save(film)" @change="open(film)" @remove="remove(film)" />
        </div>

        <HighlightsForm v-if="form" :album-id="albumId" :cloud="cloud" :film="form.film" :media="media" @close="form = null" @started="started" @refresh="refresh()" />

        <UiModal :open="choosing" :title="$t('highlights.privacyChoices')" @close="pending || (choosing = false)">
            <HighlightsConsent v-if="choosing" v-model:people="people" v-model:ai="ai" :cloud="cloud" />
            <template #footer>
                <p v-if="message" class="w-full rounded-sm border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-800" role="alert">{{ message }}</p>
                <button type="button" class="min-h-11 px-4 text-sm font-semibold text-red-800 hover:underline" :disabled="pending" @click="choose(true)">{{ $t("highlights.consent.withdraw") }}</button>
                <button type="button" class="button-primary disabled:opacity-50" :disabled="pending || !people" @click="choose(false)">{{ $t("highlights.consent.save") }}</button>
            </template>
        </UiModal>
    </section>
</template>
