<script setup lang="ts">
import type {HighlightMood, HighlightMusic, MusicResponse, MusicTrackDTO, MusicUploadDTO} from "~~/shared/types"

/** Chooses the music of a film: none, one of the app's tracks, or the member's own. */
const props = defineProps<{mood: HighlightMood; suggest: boolean}>()
const choice = defineModel<HighlightMusic | null>({required: true})
const busy = defineModel<boolean>("busy", {default: false})

const {t} = useI18n()
const problem = useHighlightProblem()
const {data, error, refresh} = useFetch<MusicResponse>("/api/music", {server: false})

// A new film starts with a track that suits its mood, until the member chooses something.
const chosen = ref(!props.suggest)
watch([data, () => props.mood], () => {
    const track = data.value?.tracks.find(({mood}) => mood === props.mood)
    if (!chosen.value && track) choice.value = {kind: "track", id: track.id}
}, {immediate: true})

// Shows the music a film already has, which can be further down the list.
const list = ref<HTMLElement | null>(null)
watch(data, () => {
    const input = !props.suggest && list.value?.querySelector<HTMLElement>("input:checked")
    const row = input && input.closest("div")
    if (row && row !== list.value) list.value!.scrollTop = Math.max(0, row.offsetTop - 36)
}, {flush: "post", once: true})

const id = ({kind, id}: HighlightMusic) => `${kind}:${id}`
const selected = computed({
    get: () => (choice.value ? id(choice.value) : ""),
    set: (value) => {
        const [kind, ...rest] = value.split(":")
        chosen.value = true
        choice.value = value ? {kind: kind as HighlightMusic["kind"], id: rest.join(":")} : null
    }
})
/** Tracks that suit the mood come first. */
const groups = computed(() => {
    const suits = (track: MusicTrackDTO) => Number(track.mood === props.mood)
    const tracks = [...(data.value?.tracks ?? [])].sort((a, b) => suits(b) - suits(a))
    return [{key: "tracks" as const, items: tracks}, {key: "uploads" as const, items: data.value?.uploads ?? []}].filter(({items}) => items.length)
})
const detail = (item: MusicTrackDTO | MusicUploadDTO) => [...(item.kind === "track" ? [item.artist, t(`highlights.form.moods.${item.mood}`)] : []), formatDuration(item.seconds)].join(" · ")

// --- listening ---------------------------------------------------------------
const player = ref<HTMLAudioElement | null>(null)
const playing = ref<string | null>(null)
const message = ref<string | null>(null)
async function listen(item: MusicTrackDTO | MusicUploadDTO) {
    const audio = player.value!
    message.value = null
    if (playing.value === id(item)) return audio.pause()
    playing.value = id(item)
    audio.src = item.url
    await audio.play().catch((reason: Error) => {
        // Pausing or choosing another track interrupts this one, which isn't a failure.
        if (reason.name === "AbortError" || playing.value !== id(item)) return
        playing.value = null
        message.value = t("highlights.music.listenFailed")
    })
}
onBeforeUnmount(() => player.value?.pause())

// --- own music ---------------------------------------------------------------
const rights = ref(false)
const limits = computed(() => data.value!.upload)
const full = computed(() => data.value!.uploads.length >= limits.value.maxFiles)
async function upload(event: Event) {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ""
    if (!file) return
    message.value = null
    if (file.size > limits.value.maxBytes) return (message.value = t("highlights.problems.music_too_large"))
    busy.value = true
    try {
        const added = await $fetch<MusicUploadDTO>("/api/music", {method: "POST", query: {title: file.name, rights: true}, body: file, headers: {"content-type": file.type || "application/octet-stream"}})
        data.value = {...data.value!, uploads: [...data.value!.uploads, added]}
        selected.value = id(added)
        rights.value = false
    } catch (reason) {
        message.value = problem(reason)
    } finally {
        busy.value = false
    }
}
async function remove(item: MusicUploadDTO) {
    if (!confirm(t("highlights.music.removeConfirm", {title: item.title}))) return
    message.value = null
    if (playing.value === id(item)) player.value?.pause()
    try {
        await $fetch(`/api/music/upload/${item.id}`, {method: "DELETE"})
        data.value = {...data.value!, uploads: data.value!.uploads.filter((other) => other.id !== item.id)}
        if (selected.value === id(item)) selected.value = ""
    } catch (reason) {
        message.value = problem(reason)
    }
}
</script>

<template>
    <fieldset class="min-w-0">
        <legend class="font-semibold">{{ $t("highlights.music.title") }}</legend>
        <audio ref="player" preload="none" @pause="player?.paused && (playing = null)" @ended="playing = null" />
        <div ref="list" class="relative mt-2 max-h-72 overflow-y-auto rounded-md border border-ink/15">
            <label class="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 has-checked:bg-brand/5">
                <input v-model="selected" type="radio" name="highlights-music" value="" class="size-5 shrink-0 accent-brand">
                <span class="min-w-0 text-sm"><span class="block font-semibold">{{ $t("highlights.music.none") }}</span><span class="block text-muted">{{ $t("highlights.music.noneHint") }}</span></span>
            </label>
            <p v-if="error" class="border-t border-ink/10 px-3 py-2 text-sm text-red-800" role="alert">
                {{ $t("highlights.music.loadFailed") }}
                <button type="button" class="min-h-11 font-semibold underline" @click="refresh()">{{ $t("highlights.music.retry") }}</button>
            </p>
            <div v-else-if="!data" class="h-40 animate-pulse border-t border-ink/10 bg-surface-3/50" />
            <template v-for="group in groups" v-else :key="group.key">
                <p class="border-t border-ink/10 bg-surface px-3 py-1.5 text-xs font-semibold text-muted">{{ $t(`highlights.music.${group.key}`) }}</p>
                <div v-for="item in group.items" :key="item.id" class="flex items-center gap-1 border-t border-ink/10 pr-1 has-checked:bg-brand/5">
                    <label class="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 py-2">
                        <input v-model="selected" type="radio" name="highlights-music" :value="id(item)" class="size-5 shrink-0 accent-brand">
                        <span class="min-w-0 text-sm"><span class="block truncate font-semibold">{{ item.title }}</span><span class="block truncate text-muted">{{ detail(item) }}</span></span>
                    </label>
                    <button
                        type="button" class="flex size-11 shrink-0 items-center justify-center rounded-full text-brand hover:bg-ink/5"
                        :aria-label="$t(playing === id(item) ? 'highlights.music.pause' : 'highlights.music.listen', {title: item.title})" @click="listen(item)"
                    >
                        <svg class="size-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path :d="playing === id(item) ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5v14l11-7z'" /></svg>
                    </button>
                    <button v-if="item.kind === 'upload'" type="button" class="flex size-11 shrink-0 items-center justify-center rounded-full text-red-800 hover:bg-ink/5" :aria-label="$t('highlights.music.remove', {title: item.title})" @click="remove(item)">
                        <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" /></svg>
                    </button>
                </div>
            </template>
        </div>

        <div v-if="data?.upload.available" class="mt-3 text-sm">
            <p v-if="full" class="text-muted">{{ $t("highlights.music.full", {count: limits.maxFiles}) }}</p>
            <template v-else>
                <label class="flex cursor-pointer items-start gap-3">
                    <input v-model="rights" type="checkbox" class="mt-0.5 size-5 shrink-0 accent-brand">
                    <span>{{ $t("highlights.music.rights") }}</span>
                </label>
                <label class="button-secondary mt-2 focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-brand" :class="rights && !busy ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'">
                    {{ $t(busy ? "highlights.music.uploading" : "highlights.music.upload") }}
                    <input type="file" class="sr-only" accept=".mp3,.m4a,.wav,.flac,audio/mpeg,audio/mp4,audio/wav,audio/flac" :disabled="!rights || busy" @change="upload">
                </label>
                <p class="mt-2 text-xs text-muted">{{ $t("highlights.music.uploadHint", {mb: Math.floor(limits.maxBytes / 1048576), min: limits.minSeconds, max: Math.floor(limits.maxSeconds / 60)}) }}</p>
            </template>
        </div>
        <p v-if="message" class="mt-2 text-sm text-red-800" role="alert">{{ message }}</p>
    </fieldset>
</template>
