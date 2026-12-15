<script setup lang="ts">
import type { AlbumDTO, VideoDTO } from '~~/shared/types'

const route = useRoute()
const id = route.params.id as string

const { data, refresh, error: loadError } = await useFetch<{ album: AlbumDTO, videos: VideoDTO[], photos: VideoDTO[] }>(`/api/albums/${id}`)
const { t, date } = useI18n()
if (loadError.value) {
  throw createError({ statusCode: 404, statusMessage: 'Album not found', fatal: true })
}

const album = computed(() => data.value!.album)
const videos = computed(() => data.value!.videos)
const photos = computed(() => data.value!.photos ?? [])
// Placeholder cover until an AI cover exists: video posters first, then photos.
const mosaic = computed(() => [...videos.value, ...photos.value].slice(0, 4))
useSeoMeta({ title: () => album.value?.name ?? t('album.fallbackTitle') })

const { refresh: refreshMe } = useMe()

const totalDuration = computed(() => videos.value.reduce((a, v) => a + (v.durationSec ?? 0), 0))
const years = computed(() => {
  const ys = [...new Set(videos.value.map(v => new Date(v.recordedAt ?? v.createdAt).getFullYear()))].sort()
  if (!ys.length) return ''
  return ys.length === 1 ? String(ys[0]) : `${ys[0]} – ${ys[ys.length - 1]}`
})
const coverStale = computed(
  () => album.value.coverStatus === 'ready' && videos.value.length !== album.value.coverVideoCount,
)

// --- cover generation -------------------------------------------------------
const generating = computed(() => album.value.coverStatus === 'generating')
const coverError = ref<string | null>(null)
async function generateCover() {
  coverError.value = null
  data.value!.album.coverStatus = 'generating'
  try {
    const updated = await $fetch<AlbumDTO>(`/api/albums/${id}/cover`, { method: 'POST' })
    data.value!.album = updated
  } catch (e) {
    coverError.value = errorMessage(e)
    await refresh()
  }
}

// --- story (future) -----------------------------------------------------------
const storyMessage = ref<string | null>(null)
async function requestStory() {
  storyMessage.value = null
  try {
    await $fetch(`/api/albums/${id}/story`, { method: 'POST' })
  } catch (e) {
    storyMessage.value = errorMessage(e)
  }
}

// --- edit / delete ----------------------------------------------------------
const editing = ref(false)
const editName = ref('')
const editDescription = ref('')
const saving = ref(false)
function openEdit() {
  editName.value = album.value.name
  editDescription.value = album.value.description ?? ''
  editing.value = true
}
async function saveEdit() {
  saving.value = true
  try {
    data.value!.album = await $fetch<AlbumDTO>(`/api/albums/${id}`, {
      method: 'PATCH',
      body: { name: editName.value, description: editDescription.value || null },
    })
    editing.value = false
  } finally {
    saving.value = false
  }
}

// --- photo viewer -------------------------------------------------------------
const viewing = ref<number | null>(null)
const viewed = computed(() => (viewing.value === null ? null : photos.value[viewing.value] ?? null))
watch(() => route.query.photo, (id) => {
  if (typeof id !== 'string') return
  const index = photos.value.findIndex(photo => photo.id === id)
  if (index >= 0) viewing.value = index
}, { immediate: true })
function showPhoto(step: number) {
  if (viewing.value === null || !photos.value.length) return
  viewing.value = (viewing.value + step + photos.value.length) % photos.value.length
}
function onViewerKey(e: KeyboardEvent) {
  if (viewing.value === null) return
  if (e.key === 'ArrowRight') showPhoto(1)
  else if (e.key === 'ArrowLeft') showPhoto(-1)
}
onMounted(() => window.addEventListener('keydown', onViewerKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onViewerKey))

const photoError = ref<string | null>(null)
watch(viewing, () => (photoError.value = null))
async function removePhoto(photo: VideoDTO) {
  if (!confirm(t('album.deletePhoto', { title: photo.title }))) return
  photoError.value = null
  try {
    await $fetch(`/api/videos/${photo.id}`, { method: 'DELETE' })
    viewing.value = null
  } catch (e) {
    photoError.value = errorMessage(e)
  }
  await refresh()
}

// Photos without a thumbnail fall back to the original, which the browser may not decode (e.g. HEIC).
const brokenPhotos = ref(new Set<string>())
function markBroken(id: string) {
  brokenPhotos.value = new Set(brokenPhotos.value).add(id)
}

const confirmingDelete = ref(false)
async function remove() {
  await $fetch(`/api/albums/${id}`, { method: 'DELETE' })
  await refreshMe()
  await navigateTo('/albums')
}

const selectingVideos = ref(false)
const selectedVideoIds = ref<string[]>([])
const confirmingVideoDelete = ref(false)
const deletingVideos = ref(false)
const videoDeleteError = ref<string | null>(null)
const selectedCount = computed(() => selectedVideoIds.value.length)

function finishSelectingVideos() {
  selectingVideos.value = false
  selectedVideoIds.value = []
  videoDeleteError.value = null
}

function closeVideoDelete() {
  if (!deletingVideos.value) confirmingVideoDelete.value = false
}

async function removeSelectedVideos() {
  if (deletingVideos.value || !selectedCount.value) return
  deletingVideos.value = true
  videoDeleteError.value = null
  try {
    await $fetch(`/api/albums/${id}/videos/delete`, { method: 'POST', body: { ids: selectedVideoIds.value } })
    confirmingVideoDelete.value = false
    finishSelectingVideos()
    await Promise.all([refresh(), refreshMe()])
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode === 404) {
      confirmingVideoDelete.value = false
      await refresh()
      const remaining = new Set(videos.value.map(video => video.id))
      selectedVideoIds.value = selectedVideoIds.value.filter(id => remaining.has(id))
      videoDeleteError.value = t('album.videoSelectionChanged')
    } else {
      videoDeleteError.value = t('album.videoDeleteFailed')
    }
  } finally {
    deletingVideos.value = false
  }
}

// Poll while a cover is being generated in the background (e.g. triggered after upload).
onMounted(() => {
  const timer = setInterval(() => {
    if (generating.value) refresh()
  }, 6000)
  onBeforeUnmount(() => clearInterval(timer))
})
</script>

<template>
  <div v-if="album" class="pb-16">
    <!-- Cover header -->
    <section class="grid items-center gap-8 border-b border-ink/15 px-4 py-8 md:grid-cols-[1fr_2fr] md:px-12 md:py-10">
      <div class="mx-auto w-full max-w-sm -rotate-1 border border-ink/15 bg-surface-2 p-2 pb-5 shadow-sm">
        <div class="aspect-[4/3] overflow-hidden bg-surface-3">
          <img v-if="album.coverUrl" :src="album.coverUrl" :alt="album.name" class="h-full w-full object-cover">
          <div v-else-if="mosaic.length" class="grid h-full gap-1" :class="mosaic.length > 1 ? 'grid-cols-2' : 'grid-cols-1'">
            <div v-for="(v, index) in mosaic" :key="v.id" class="overflow-hidden" :class="mosaic.length === 3 && index === 0 ? 'row-span-2' : ''">
              <img v-if="v.thumbnailUrl" :src="v.thumbnailUrl" alt="" class="h-full w-full object-cover">
            </div>
          </div>
          <MemoryIllustration v-else />
        </div>
      </div>

      <div class="min-w-0">
        <NuxtLink to="/albums" class="mb-3 inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-widest text-muted hover:text-ink">
          {{ $t('album.allAlbums') }}
        </NuxtLink>
        <h1 class="max-w-3xl break-words text-4xl leading-tight md:text-5xl">{{ album.name }}</h1>
        <p class="mt-2 text-sm text-muted">
          {{ $t('browse.videosCount', { count: videos.length }) }}
          <template v-if="photos.length"> · {{ $t('browse.photosCount', { count: photos.length }) }}</template>
          <template v-if="totalDuration"> · {{ formatDuration(totalDuration) }}</template>
          <template v-if="years"> · {{ years }}</template>
        </p>
        <p v-if="album.description" class="mt-3 max-w-2xl text-ink">{{ album.description }}</p>

        <div class="mt-5 flex flex-wrap gap-2">
          <NuxtLink
            v-if="videos.length"
            :to="`/watch/${videos[0]!.id}`"
            class="inline-flex items-center gap-2 rounded-sm bg-brand px-5 py-2 font-bold text-white transition hover:bg-brand-dark"
          >
            <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
            {{ $t('common.play') }}
          </NuxtLink>
          <NuxtLink
            :to="{ path: '/upload', query: { album: album.id } }"
            class="inline-flex items-center gap-2 rounded-sm bg-ink/5 px-5 py-2 font-semibold backdrop-blur transition hover:bg-ink/5"
          >
            {{ $t('album.addVideos') }}
          </NuxtLink>
          <button
            type="button"
            class="inline-flex items-center gap-2 rounded-sm bg-ink/5 px-5 py-2 font-semibold backdrop-blur transition hover:bg-ink/5 disabled:opacity-60"
            :disabled="generating || !videos.length"
            :title="!videos.length ? $t('album.addVideoFirst') : ''"
            @click="generateCover"
          >
            <span v-if="generating" class="h-4 w-4 animate-spin rounded-full border-2 border-ink/40 border-t-brand" />
            <svg v-else class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l1.8 4.6L18 9.5l-4.2 1.9L12 16l-1.8-4.6L6 9.5l4.2-1.9zM5 17l.9 2.1L8 20l-2.1.9L5 23l-.9-2.1L2 20l2.1-.9zM19 15l.7 1.6 1.6.7-1.6.7L19 19.6l-.7-1.6-1.6-.7 1.6-.7z" /></svg>
            {{ generating ? $t('album.generating') : album.coverUrl ? $t('album.regenerateCover') : $t('album.generateCover') }}
          </button>
          <button type="button" class="rounded-sm bg-ink/5 px-4 py-2 font-semibold transition hover:bg-ink/5" @click="openEdit">{{ $t('common.edit') }}</button>
          <button type="button" class="rounded-sm bg-ink/5 px-4 py-2 font-semibold text-red-800 transition hover:bg-red-500/30" @click="confirmingDelete = true">{{ $t('common.delete') }}</button>
        </div>
        <p v-if="coverError" class="mt-3 max-w-xl rounded-sm border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-800">{{ coverError }}</p>
        <p v-if="coverStale" class="mt-3 text-xs text-muted">{{ $t('album.coverStale') }}</p>
      </div>
    </section>

    <!-- Videos -->
    <section class="px-4 pt-6 md:px-12">
      <div v-if="videos.length || selectingVideos" class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-xl font-bold">{{ $t('album.videosTitle') }}</h2>
          <p v-if="selectingVideos" class="mt-1 text-sm text-muted" aria-live="polite">{{ $t('album.videosSelected', { count: selectedCount }) }}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button v-if="!selectingVideos" type="button" class="min-h-11 rounded-sm border border-ink/15 px-4 text-sm font-semibold hover:bg-ink/5" @click="selectingVideos = true">
            {{ $t('album.selectVideos') }}
          </button>
          <template v-else>
            <button type="button" class="min-h-11 rounded-sm px-4 text-sm font-semibold text-muted hover:bg-ink/5" @click="finishSelectingVideos">{{ $t('common.cancel') }}</button>
            <button type="button" class="min-h-11 rounded-sm border border-red-700/40 px-4 text-sm font-bold text-red-800 hover:bg-red-700/10 disabled:opacity-50" :disabled="!selectedCount" @click="videoDeleteError = null; confirmingVideoDelete = true">
              {{ selectedCount ? $t('album.deleteSelectedVideos', { count: selectedCount }) : $t('album.deleteVideoSelection') }}
            </button>
          </template>
        </div>
      </div>
      <p v-if="videoDeleteError && !confirmingVideoDelete" class="mb-3 text-sm text-red-800" role="alert">{{ videoDeleteError }}</p>
      <ul v-if="selectingVideos && videos.length" class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <li v-for="v in videos" :key="v.id" class="min-w-0">
          <label class="flex min-h-20 cursor-pointer items-center gap-3 rounded-md border border-ink/15 bg-surface-2 p-3 transition hover:border-brand has-checked:border-brand has-checked:bg-brand/5">
            <input v-model="selectedVideoIds" type="checkbox" :value="v.id" class="size-5 shrink-0 accent-brand">
            <span class="flex aspect-video w-20 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-surface-3">
              <img v-if="v.thumbnailUrl" :src="v.thumbnailUrl" alt="" loading="lazy" class="size-full object-cover">
              <svg v-else class="size-6 text-muted" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
            </span>
            <span class="min-w-0">
              <span class="block truncate font-semibold">{{ v.title }}</span>
              <span v-if="v.durationSec" class="block text-xs text-muted">{{ formatDuration(v.durationSec) }}</span>
            </span>
          </label>
        </li>
      </ul>
      <div v-else-if="videos.length" class="grid gap-x-3 gap-y-6 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
        <VideoCard v-for="v in videos" :key="v.id" :video="v" class="!w-full" />
      </div>
      <div v-else-if="!photos.length" class="rounded-md border border-dashed border-ink/15 p-12 text-center text-muted">
        {{ $t('album.empty') }}
        <NuxtLink :to="{ path: '/upload', query: { album: album.id } }" class="text-ink underline">{{ $t('album.uploadFirst') }}</NuxtLink>
      </div>
    </section>

    <!-- Photos -->
    <section v-if="photos.length" class="px-4 pt-10 md:px-12">
      <h2 class="mb-3 text-xl font-bold">{{ $t('album.photosTitle') }}</h2>
      <ul class="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
        <li v-for="p in photos" :key="p.id" class="aspect-square overflow-hidden rounded-sm bg-surface-3">
          <button type="button" class="block h-full w-full" :title="p.title" @click="viewing = photos.indexOf(p)">
            <span v-if="brokenPhotos.has(p.id) && !p.thumbnailUrl" class="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-center text-muted">
              <svg class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.5" /><path d="M21 16l-5-5-9 8" /></svg>
              <span class="w-full truncate text-[11px] font-semibold">{{ p.title }}</span>
              <span class="text-[10px]">{{ $t('album.noPreview') }}</span>
            </span>
            <img v-else :src="p.thumbnailUrl ?? p.streamUrl" :alt="p.title" loading="lazy" class="h-full w-full object-cover" @error="markBroken(p.id)">
          </button>
        </li>
      </ul>
    </section>

    <!-- Coming soon: AI story -->
    <section class="mx-4 mt-12 rounded-md border border-ink/15 bg-gradient-to-r from-white/[0.04] to-transparent p-6 md:mx-12">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p class="text-[11px] font-bold uppercase tracking-widest text-amber-800">{{ $t('album.comingSoon') }}</p>
          <h2 class="text-xl font-bold">{{ $t('album.storyTitle') }}</h2>
          <p class="mt-1 max-w-xl text-sm text-muted">
            {{ $t('album.storyText') }}
          </p>
        </div>
        <button type="button" class="rounded-sm border border-ink/30 px-4 py-2 text-sm font-semibold transition hover:border-ink" @click="requestStory">
          {{ $t('album.generateStory') }}
        </button>
      </div>
      <p v-if="storyMessage" class="mt-3 text-sm text-amber-800">{{ storyMessage }}</p>
    </section>

    <UiModal :open="!!viewed" :title="viewed?.title" size="lg" @close="viewing = null">
      <figure v-if="viewed">
        <div class="relative flex items-center justify-center bg-black">
          <!-- An original the browser can't decode (e.g. HEIC) is shown through its thumbnail, if any. -->
          <img
            v-if="!brokenPhotos.has(viewed.id) || viewed.thumbnailUrl"
            :src="brokenPhotos.has(viewed.id) ? viewed.thumbnailUrl! : viewed.streamUrl"
            :alt="viewed.title"
            class="max-h-[65dvh] w-auto max-w-full object-contain"
            @error="markBroken(viewed.id)"
          >
          <p v-else class="px-6 py-24 text-sm text-white/70">{{ $t('album.noPreview') }}</p>
          <template v-if="photos.length > 1">
            <button type="button" class="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white hover:bg-black/80" :aria-label="$t('album.previousPhoto')" @click="showPhoto(-1)">
              <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M15 6l-6 6 6 6" /></svg>
            </button>
            <button type="button" class="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white hover:bg-black/80" :aria-label="$t('album.nextPhoto')" @click="showPhoto(1)">
              <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 6l6 6-6 6" /></svg>
            </button>
          </template>
        </div>
        <figcaption class="flex flex-wrap items-center justify-between gap-2 px-6 py-3 text-sm text-muted">
          <span class="flex flex-wrap items-center gap-3">
            <span>{{ date(viewed.recordedAt ?? viewed.createdAt) }} · {{ (viewing ?? 0) + 1 }}/{{ photos.length }}</span>
            <MediaLocationLink v-if="viewed.location" :location="viewed.location" />
          </span>
          <span class="flex gap-3">
            <a :href="viewed.streamUrl" target="_blank" rel="noopener" class="font-semibold text-ink underline">{{ $t('album.openOriginal') }}</a>
            <button type="button" class="font-semibold text-red-800" @click="removePhoto(viewed)">{{ $t('common.delete') }}</button>
          </span>
        </figcaption>
        <p v-if="photoError" class="mx-6 mb-3 rounded-sm border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-800">{{ photoError }}</p>
      </figure>
    </UiModal>

    <UiModal :open="editing" :title="$t('album.editTitle')" size="sm" @close="editing = false">
      <form class="space-y-3" @submit.prevent="saveEdit">
        <input v-model="editName" type="text" maxlength="80" required class="w-full rounded-sm border border-ink/15 bg-surface-2 px-3 py-2 outline-none focus:border-brand">
        <textarea v-model="editDescription" rows="3" maxlength="500" class="w-full resize-none rounded-sm border border-ink/15 bg-surface-2 px-3 py-2 text-sm outline-none focus:border-brand" :placeholder="$t('album.descriptionPlaceholder')" />
      </form>
      <template #footer>
        <button type="button" class="px-4 py-2 text-sm font-semibold text-muted hover:text-ink" @click="editing = false">{{ $t('common.cancel') }}</button>
        <button type="button" class="rounded-sm bg-brand px-4 py-2 text-sm font-bold text-white hover:bg-brand-dark disabled:opacity-50" :disabled="saving || !editName.trim()" @click="saveEdit">{{ $t('common.save') }}</button>
      </template>
    </UiModal>

    <UiModal :open="confirmingDelete" :title="$t('album.deleteTitle')" size="sm" @close="confirmingDelete = false">
      <p class="text-sm text-ink">
        {{ $t('album.deleteText', { name: album.name, count: videos.length, videos: $t('common.videos', { count: videos.length }) }) }}
      </p>
      <template #footer>
        <button type="button" class="px-4 py-2 text-sm font-semibold text-muted hover:text-ink" @click="confirmingDelete = false">{{ $t('common.cancel') }}</button>
        <button type="button" class="rounded-sm bg-brand text-white px-4 py-2 text-sm font-bold hover:bg-brand-dark" @click="remove">{{ $t('album.deleteConfirm') }}</button>
      </template>
    </UiModal>

    <UiModal :open="confirmingVideoDelete" :title="$t('album.deleteSelectedVideos', { count: selectedCount })" size="sm" @close="closeVideoDelete">
      <p class="text-sm text-ink">{{ $t('album.deleteSelectedVideosText', { count: selectedCount, name: album.name }) }}</p>
      <p v-if="videoDeleteError" class="mt-3 text-sm text-red-800" role="alert">{{ videoDeleteError }}</p>
      <template #footer>
        <button type="button" class="px-4 py-2 text-sm font-semibold text-muted hover:text-ink disabled:opacity-50" :disabled="deletingVideos" @click="closeVideoDelete">{{ $t('common.cancel') }}</button>
        <button type="button" class="rounded-sm bg-red-800 px-4 py-2 text-sm font-bold text-white hover:bg-red-900 disabled:opacity-50" :disabled="deletingVideos" @click="removeSelectedVideos">
          {{ deletingVideos ? $t('album.deletingVideos') : $t('album.deleteSelectedVideos', { count: selectedCount }) }}
        </button>
      </template>
    </UiModal>
  </div>
</template>
