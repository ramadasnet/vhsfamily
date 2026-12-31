<script setup lang="ts">
import type {HighlightDTO} from "~~/shared/types"

/** One film: being made, ready to watch, or failed. */
const props = defineProps<{film: HighlightDTO; changeable: boolean; pending: boolean}>()
defineEmits<{stop: []; save: []; change: []; remove: []}>()

const {date} = useI18n()
const making = computed(() => isMakingHighlight(props.film))
const percent = computed(() => Math.round(props.film.progress * 100))
const stateId = useId()
</script>

<template>
    <article class="rounded-md border border-ink/15 bg-surface-2 p-4 sm:p-5">
        <div v-if="film.state === 'failed'">
            <h3 class="text-lg">{{ $t("highlights.failed") }}</h3>
            <p class="mt-1 text-sm">{{ $t(`highlights.errors.${film.error ?? "engine"}`) }} {{ $t("highlights.failedFree") }}</p>
            <button type="button" class="button-secondary mt-3" :disabled="pending" @click="$emit('remove')">{{ $t("common.dismiss") }}</button>
        </div>

        <div v-if="making">
            <div class="flex items-center justify-between gap-4">
                <h3 :id="stateId" class="text-lg" role="status">{{ $t(`highlights.states.${film.state as "queued" | "looking" | "choosing" | "rendering"}`) }}</h3>
                <span class="text-sm tabular-nums text-muted" aria-hidden="true">{{ percent }}%</span>
            </div>
            <div class="mt-2 h-2 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="percent" :aria-labelledby="stateId">
                <div class="h-full rounded-full bg-brand transition-[width] duration-700" :style="{width: `${Math.max(2, percent)}%`}" />
            </div>
            <div class="mt-3 flex flex-wrap items-center justify-between gap-3">
                <p class="text-sm text-muted">{{ $t("highlights.leave") }} <template v-if="film.filmUrl">{{ $t("highlights.changing") }}</template></p>
                <button type="button" class="button-secondary" :disabled="pending" @click="$emit('stop')">{{ $t("highlights.stop") }}</button>
            </div>
        </div>

        <div v-if="film.filmUrl" class="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:items-center" :class="making ? 'mt-4' : ''">
            <video :key="film.filmUrl" :src="film.filmUrl" :poster="film.posterUrl ?? undefined" :aria-label="film.title || $t('highlights.title')" controls playsinline preload="none" class="max-h-[60dvh] w-full rounded-sm bg-black" :class="film.portrait ? 'aspect-[9/16]' : 'aspect-video'" />
            <div v-if="!making" class="min-w-0">
                <p class="text-sm font-semibold text-sage">{{ $t("highlights.ready") }}</p>
                <h3 class="wrap-break-word text-2xl">{{ film.title || $t("highlights.title") }}</h3>
                <p v-if="film.error" class="mt-2 text-sm text-red-800" role="alert">{{ $t("highlights.changeFailed") }} {{ $t(`highlights.errors.${film.error}`) }}</p>
                <p v-if="film.expiresAt" class="mt-2 text-sm text-muted">{{ $t("highlights.onlyYou", {date: date(film.expiresAt)}) }}</p>
                <p v-if="film.skipped" class="mt-1 text-sm text-muted">{{ $t("highlights.skipped", {count: film.skipped}) }}</p>
                <div class="mt-4 flex flex-wrap gap-2">
                    <button type="button" class="button-primary disabled:opacity-50" :disabled="pending" @click="$emit('save')">{{ $t("highlights.save") }}</button>
                    <a :href="film.filmUrl" :download="`${film.title || $t('highlights.title')}.mp4`" class="button-secondary">{{ $t("common.download") }}</a>
                    <button v-if="changeable && film.editsLeft" type="button" class="button-secondary" :disabled="pending" @click="$emit('change')">{{ $t("highlights.change") }}</button>
                    <button type="button" class="button-secondary !text-red-800" :disabled="pending" @click="$emit('remove')">{{ $t("common.delete") }}</button>
                </div>
            </div>
        </div>
    </article>
</template>
