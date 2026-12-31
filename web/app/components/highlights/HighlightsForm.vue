<script setup lang="ts">
import type {AlbumHighlightsResponse, HighlightDTO, HighlightMood, VideoDTO} from "~~/shared/types"

/** Starts a film of an album, or changes `film`. Asks for the member's consent first when it is missing. */
const props = defineProps<{albumId: string; cloud: AlbumHighlightsResponse["cloud"]; film: HighlightDTO | null; media: VideoDTO[]}>()
const emit = defineEmits<{close: []; started: []; refresh: []}>()

const problem = useHighlightProblem()
const moods: HighlightMood[] = ["warm", "upbeat", "nostalgic", "calm"]
const {film} = props

const mood = ref<HighlightMood>(film?.mood ?? "warm")
const seconds = ref(60)
const title = ref(film?.title ?? "")
const subtitle = ref(film?.subtitle ?? "")
const music = ref(film?.music ?? null)
const kept = ref(film?.scenes.map((scene) => scene.id) ?? [])
const thumbnails = computed(() => new Map(props.media.map((item) => [item.id, item.thumbnailUrl])))

const step = ref<"options" | "consent">("options")
const people = ref(false)
const ai = ref(false)
const uploading = ref(false)
const pending = ref(false)
const message = ref<string | null>(null)
/** Sent again when a request is repeated, so a lost answer doesn't lead to a second film. */
const requestKey = crypto.randomUUID()

const top = ref<HTMLElement | null>(null)
async function show(next: typeof step.value) {
    step.value = next
    await nextTick()
    top.value?.focus({preventScroll: true})
    top.value?.closest("dialog")?.firstElementChild?.scrollTo(0, 0)
}

const blocked = computed(() => pending.value || uploading.value || (step.value === "consent" ? !people.value : !!film && !kept.value.length))
const heading = computed(() => step.value === "consent" ? "highlights.consent.title" as const : film ? "highlights.form.change" as const : "highlights.form.create" as const)
const action = computed(() => {
    if (pending.value) return "highlights.form.starting" as const
    if (step.value === "consent") return "highlights.consent.agree" as const
    if (!props.cloud.consent.given) return "highlights.form.continue" as const
    return film ? "highlights.form.apply" as const : "highlights.form.start" as const
})

async function submit() {
    if (blocked.value) return
    message.value = null
    if (step.value === "options" && !props.cloud.consent.given) return show("consent")
    pending.value = true
    let agreed = props.cloud.consent.given
    try {
        if (step.value === "consent") {
            const {version, steps} = props.cloud.consent
            await $fetch("/api/highlights/consent", {method: "PUT", body: {version, ai: ai.value && steps.length > 0}})
            agreed = true
        }
        const options = {mood: mood.value, music: music.value}
        if (film) {
            await $fetch(`/api/highlights/${film.id}/edit`, {method: "POST", body: {
                ...options, title: title.value.trim(), subtitle: subtitle.value.trim(),
                scenes: film.scenes.filter((scene) => kept.value.includes(scene.id)).map(({id}) => ({id}))
            }})
        } else {
            await $fetch(`/api/albums/${props.albumId}/highlights`, {method: "POST", body: {...options, requestKey, seconds: seconds.value, title: title.value.trim() || undefined}})
        }
        emit("started")
    } catch (error) {
        message.value = problem(error)
        const code = problemCode(error)
        // The wording changed, consent was withdrawn elsewhere, or a film was started in another tab.
        emit("refresh")
        if (code === "consent_required" || code === "consent_outdated") {
            people.value = false
            ai.value = false
            await show("consent")
        } else if (agreed && step.value === "consent") {
            await show("options")
        }
    } finally {
        pending.value = false
    }
}
</script>

<template>
    <UiModal open :title="$t(heading)" @close="pending || emit('close')">
        <form id="highlights-form" ref="top" tabindex="-1" class="outline-none" :aria-label="$t(heading)" @submit.prevent="submit">
            <HighlightsConsent v-if="step === 'consent'" v-model:people="people" v-model:ai="ai" :cloud="cloud" />
            <!-- Kept while consent is asked for, so going back loses nothing. -->
            <div v-show="step === 'options'" class="space-y-6">
                <p v-if="film" class="text-sm text-muted">{{ $t("highlights.form.changesLeft", {count: film.editsLeft}) }}</p>

                <fieldset>
                    <legend class="font-semibold">{{ $t("highlights.form.mood") }}</legend>
                    <div class="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <label v-for="option in moods" :key="option" class="flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-ink/20 px-3 text-sm font-semibold has-checked:border-brand has-checked:bg-brand has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-offset-4 has-focus-visible:outline-brand">
                            <input v-model="mood" type="radio" name="highlights-mood" :value="option" class="sr-only">
                            {{ $t(`highlights.form.moods.${option}`) }}
                        </label>
                    </div>
                </fieldset>

                <fieldset v-if="!film">
                    <legend class="font-semibold">{{ $t("highlights.form.length") }}</legend>
                    <div class="mt-1 flex flex-col sm:flex-row sm:flex-wrap sm:gap-x-6">
                        <label v-for="option in [30, 60, 90]" :key="option" class="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                            <input v-model="seconds" type="radio" name="highlights-seconds" :value="option" class="size-5 accent-brand">
                            {{ $t("highlights.form.seconds", {count: option}) }}
                        </label>
                    </div>
                    <p class="text-xs text-muted">{{ $t("highlights.form.lengthHint") }}</p>
                </fieldset>

                <div>
                    <label for="highlights-title" class="font-semibold">{{ $t("highlights.form.title") }}</label>
                    <input id="highlights-title" v-model="title" type="text" maxlength="60" class="mt-2 min-h-11 w-full rounded-sm border border-ink/20 bg-surface-2 px-3 py-2 outline-none focus:border-brand" :aria-describedby="film ? undefined : 'highlights-title-hint'">
                    <p v-if="!film" id="highlights-title-hint" class="mt-1 text-xs text-muted">{{ $t("highlights.form.titleHint") }}</p>
                </div>
                <div v-if="film">
                    <label for="highlights-subtitle" class="font-semibold">{{ $t("highlights.form.subtitle") }}</label>
                    <input id="highlights-subtitle" v-model="subtitle" type="text" maxlength="80" class="mt-2 min-h-11 w-full rounded-sm border border-ink/20 bg-surface-2 px-3 py-2 outline-none focus:border-brand">
                </div>

                <HighlightsMusic v-model="music" v-model:busy="uploading" :mood="mood" :suggest="!film" />

                <fieldset v-if="film">
                    <legend class="font-semibold">{{ $t("highlights.form.moments") }}</legend>
                    <p class="text-xs text-muted">{{ $t("highlights.form.momentsHint") }}</p>
                    <ul class="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
                        <li v-for="(scene, index) in film.scenes" :key="scene.id">
                            <label class="relative block aspect-video cursor-pointer overflow-hidden rounded-sm border-2 border-transparent bg-surface-3 opacity-50 has-checked:border-brand has-checked:opacity-100 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand">
                                <img v-if="thumbnails.get(scene.mediaId)" :src="thumbnails.get(scene.mediaId)!" alt="" loading="lazy" class="size-full object-cover">
                                <input v-model="kept" type="checkbox" :value="scene.id" class="absolute left-1.5 top-1.5 size-5 accent-brand" :aria-label="$t('highlights.form.moment', {count: index + 1})">
                                <span class="absolute bottom-1 right-1 rounded-sm bg-black/70 px-1.5 text-xs text-white" aria-hidden="true">{{ index + 1 }}</span>
                            </label>
                        </li>
                    </ul>
                </fieldset>
            </div>
        </form>
        <template #footer>
            <p v-if="message" class="w-full rounded-sm border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-800" role="alert">{{ message }}</p>
            <button v-if="step === 'consent'" type="button" class="min-h-11 px-4 text-sm font-semibold text-muted hover:text-ink" :disabled="pending" @click="show('options')">{{ $t("common.back") }}</button>
            <button v-else type="button" class="min-h-11 px-4 text-sm font-semibold text-muted hover:text-ink" :disabled="pending" @click="emit('close')">{{ $t("common.cancel") }}</button>
            <button type="submit" form="highlights-form" class="button-primary disabled:opacity-50" :disabled="blocked">{{ $t(action) }}</button>
        </template>
    </UiModal>
</template>
