<script setup lang="ts">
const {t, date: dtf} = useI18n()
useSeoMeta({title: () => t("upload.title")})

const route = useRoute()
const {items, isUploading, addFiles, remove, clearFinished, uploadAll, cancel} = useVideoUpload()
const {videosLeft, limits, isPremium, refresh: refreshMe} = useMe()

const target = ref<{albumId?: string; newAlbum?: {name: string; description?: string}}>(route.query.album ? {albumId: String(route.query.album)} : {})
const dragging = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const globalError = ref<string | null>(null)
const finished = ref<{albumId: string; count: number} | null>(null)

const pendingCount = computed(() => items.value.filter((i) => i.status === "pending" || i.status === "error").length)
const overLimit = computed(() => !isPremium.value && videosLeft.value !== null && pendingCount.value > videosLeft.value)
const targetValid = computed(() => !!target.value.albumId || !!target.value.newAlbum?.name)
const canStart = computed(() => pendingCount.value > 0 && targetValid.value && !isUploading.value && !overLimit.value)

function onDrop(e: DragEvent) {
    dragging.value = false
    if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files)
}
function onPick(e: Event) {
    const input = e.target as HTMLInputElement
    if (input.files?.length) addFiles(input.files)
    input.value = ""
}

async function start() {
    globalError.value = null
    finished.value = null
    try {
        const {albumId, uploaded} = await uploadAll(target.value)
        await refreshMe()
        if (albumId && uploaded.length) {
            finished.value = {albumId, count: uploaded.length}
            // Kick off the AI cover in the background; the album page polls for it.
            // `auto` limits it to the included allowance so credits are never spent silently.
            $fetch(`/api/albums/${albumId}/cover`, {method: "POST", body: {auto: true}}).catch(() => {})
            target.value = {albumId}
        }
    } catch (e) {
        globalError.value = errorMessage(e)
    }
}

function clearDone() {
    clearFinished()
    finished.value = null
}
</script>

<template>
    <div class="mx-auto max-w-5xl px-4 pb-20 pt-8 md:px-8">
        <div class="mb-6">
            <h1 class="text-3xl font-black md:text-4xl">{{ $t("upload.heading") }}</h1>
            <p class="mt-1 text-sm text-muted">
                <template v-if="limits && videosLeft !== null && videosLeft !== Infinity">
                    {{ $t("upload.freeLeft", {left: videosLeft, max: limits.maxVideos}) }} · <NuxtLink to="/family#plan" class="text-white underline">{{ $t("common.goPremium") }}</NuxtLink> {{ $t("albums.premiumForUnlimited") }}
                </template>
                <template v-else>{{ $t("upload.unlimitedNote", {size: formatBytes(limits?.maxVideoBytes)}) }}</template>
            </p>
        </div>

        <div class="grid gap-8 lg:grid-cols-[1fr_360px]">
            <!-- Left: files -->
            <div>
                <div
                    class="relative flex min-h-48 cursor-pointer flex-col items-center justify-center rounded-md border-2 border-dashed p-8 text-center transition"
                    :class="dragging ? 'border-brand bg-brand/10' : 'border-white/20 bg-white/[0.03] hover:border-white/50'"
                    @dragover.prevent="dragging = true"
                    @dragleave.prevent="dragging = false"
                    @drop.prevent="onDrop"
                    @click="fileInput?.click()"
                >
                    <input ref="fileInput" type="file" accept="video/*,.mkv,.avi" multiple class="hidden" @change="onPick" />
                    <svg class="mb-3 h-10 w-10 text-white/50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 16V4m0 0l-4 4m4-4l4 4M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" /></svg>
                    <p class="font-semibold">{{ $t("upload.drop") }}</p>
                    <p class="mt-1 text-xs text-white/50">{{ $t("upload.formats", {size: formatBytes(limits?.maxVideoBytes)}) }}</p>
                </div>

                <div v-if="overLimit" class="mt-4 rounded-sm border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-100">
                    {{ $t("upload.overLimit", {count: pendingCount, left: videosLeft}) }}
                    <NuxtLink to="/family#plan" class="font-semibold underline">{{ $t("common.goPremium") }}</NuxtLink>
                </div>

                <ul v-if="items.length" class="mt-6 space-y-3">
                    <li v-for="item in items" :key="item.id" class="flex gap-4 rounded-md border border-white/10 bg-surface-2 p-3">
                        <div class="relative h-20 w-36 shrink-0 overflow-hidden rounded-sm bg-black">
                            <img v-if="item.meta?.posterUrl" :src="item.meta.posterUrl" alt="" class="h-full w-full object-cover" />
                            <div v-else class="flex h-full items-center justify-center text-white/30">
                                <svg class="h-8 w-8" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                            </div>
                            <span v-if="item.meta?.durationSec" class="absolute bottom-1 right-1 rounded-sm bg-black/80 px-1 text-[10px] font-semibold">{{ formatDuration(item.meta.durationSec) }}</span>
                        </div>

                        <div class="min-w-0 flex-1">
                            <input
                                v-model="item.title"
                                type="text"
                                maxlength="120"
                                :disabled="item.status !== 'pending' && item.status !== 'error'"
                                class="w-full rounded-sm border border-transparent bg-transparent px-1 py-0.5 font-semibold outline-none transition hover:border-white/20 focus:border-white/60 disabled:opacity-70"
                            />
                            <input
                                v-model="item.description"
                                type="text"
                                maxlength="1000"
                                :placeholder="$t('upload.descriptionPlaceholder')"
                                :disabled="item.status !== 'pending' && item.status !== 'error'"
                                class="mt-0.5 w-full rounded-sm border border-transparent bg-transparent px-1 py-0.5 text-sm text-white/80 outline-none transition placeholder:text-white/30 hover:border-white/20 focus:border-white/60 disabled:opacity-70"
                            />
                            <p class="mt-1 px-1 text-xs text-white/50">
                                {{ formatBytes(item.file.size) }}
                                <template v-if="item.meta?.width"> · {{ item.meta.width }}×{{ item.meta.height }}</template>
                                · {{ dtf(item.file.lastModified) }}
                            </p>

                            <div v-if="item.status === 'uploading'" class="mt-2 h-1.5 w-full overflow-hidden rounded bg-white/10">
                                <div class="h-full bg-brand transition-all" :style="{width: `${Math.round(item.progress * 100)}%`}" />
                            </div>
                            <p v-if="item.status === 'uploading'" class="mt-1 px-1 text-xs text-white/60">{{ $t("upload.uploading", {pct: Math.round(item.progress * 100)}) }}</p>
                            <p v-else-if="item.status === 'done'" class="mt-1 px-1 text-xs text-emerald-300">{{ $t("upload.uploaded") }}</p>
                            <p v-else-if="item.status === 'error'" class="mt-1 px-1 text-xs text-red-300">{{ item.error }} – {{ $t("upload.retryNote") }}</p>
                            <p v-else-if="item.status === 'cancelled'" class="mt-1 px-1 text-xs text-white/40">{{ $t("upload.cancelled") }}</p>
                        </div>

                        <div class="flex shrink-0 flex-col items-end gap-1">
                            <button v-if="item.status === 'uploading'" type="button" class="rounded-sm px-2 py-1 text-xs font-semibold text-white/60 hover:text-white" @click="cancel(item.id)">
                                {{ $t("common.cancel") }}
                            </button>
                            <button v-else type="button" class="rounded-full p-1 text-white/50 hover:bg-white/10 hover:text-white" :aria-label="$t('upload.remove')" @click="remove(item.id)">
                                <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18" /></svg>
                            </button>
                        </div>
                    </li>
                </ul>
            </div>

            <!-- Right: album + action -->
            <aside class="space-y-4 lg:sticky lg:top-24 lg:self-start">
                <div class="rounded-md border border-white/10 bg-surface-2 p-4">
                    <h2 class="mb-3 text-sm font-bold uppercase tracking-wider text-white/60">{{ $t("upload.albumHeading") }}</h2>
                    <AlbumPicker v-model="target" />
                </div>

                <button type="button" class="w-full rounded-sm bg-brand py-3 text-base font-bold transition hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-40" :disabled="!canStart" @click="start">
                    <template v-if="isUploading">{{ $t("upload.uploadingShort") }}</template>
                    <template v-else-if="pendingCount">{{ $t("upload.start", {count: pendingCount}) }}</template>
                    <template v-else>{{ $t("upload.chooseVideos") }}</template>
                </button>
                <p v-if="!targetValid && pendingCount" class="text-xs text-amber-200">{{ $t("upload.pickAlbum") }}</p>
                <p v-if="globalError" class="text-sm text-red-300">{{ globalError }}</p>

                <div v-if="finished" class="rounded-md border border-emerald-400/30 bg-emerald-400/10 p-4 text-sm">
                    <p class="font-semibold text-emerald-200">{{ $t("upload.done", {count: finished.count}) }}</p>
                    <p class="mt-1 text-white/70">{{ $t("upload.coverNote") }}</p>
                    <div class="mt-3 flex gap-2">
                        <NuxtLink :to="`/albums/${finished.albumId}`" class="rounded-sm bg-white px-3 py-1.5 text-xs font-bold text-black">{{ $t("upload.openAlbum") }}</NuxtLink>
                        <button type="button" class="rounded-sm bg-white/10 px-3 py-1.5 text-xs font-semibold" @click="clearDone">{{ $t("upload.uploadMore") }}</button>
                    </div>
                </div>

                <p class="text-xs text-white/40">
                    {{ $t("upload.preferImporting") }} <NuxtLink to="/import/google-photos" class="text-white/70 underline">{{ $t("upload.importLink") }}</NuxtLink
                    >.
                </p>
            </aside>
        </div>
    </div>
</template>
