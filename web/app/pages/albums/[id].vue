<script setup lang="ts">
import type { AlbumDTO, VideoDTO } from '~~/shared/types'

const route = useRoute()
const id = route.params.id as string

const { data, refresh, error: loadError } = await useFetch<{ album: AlbumDTO, videos: VideoDTO[], photos: VideoDTO[] }>(`/api/albums/${id}`)
const { t } = useI18n()
if (loadError.value) {
  throw createError({ statusCode: 404, statusMessage: 'Album not found', fatal: true })
}

const album = computed(() => data.value!.album)
const videos = computed(() => data.value!.videos)
const photos = computed(() => data.value!.photos ?? [])
useSeoMeta({ title: () => album.value?.name ?? t('album.fallbackTitle') })

const { refresh: refreshMe } = useMe()

const totalDuration = computed(() => videos.value.reduce((a, v) => a + (v.durationSec ?? 0), 0))
const years = computed(() => {
  const ys = [...new Set(videos.value.map(v => new Date(v.recordedAt ?? v.createdAt).getFullYear()))].sort()
  if (!ys.length) return ''
  return ys.length === 1 ? String(ys[0]) : `${ys[0]} – ${ys[ys.length - 1]}`
})
const coverStale = computed(
  () => album.value.coverStatus === 'ready' && videos.value.length > album.value.coverVideoCount,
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

async function removePhoto(photo: VideoDTO) {
  if (!confirm(t('album.deletePhoto', { title: photo.title }))) return
  await $fetch(`/api/videos/${photo.id}`, { method: 'DELETE' })
  await refresh()
}

const confirmingDelete = ref(false)
async function remove() {
  await $fetch(`/api/albums/${id}`, { method: 'DELETE' })
  await refreshMe()
  await navigateTo('/albums')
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
          <div v-else-if="videos.length" class="grid h-full gap-1" :class="videos.length > 1 ? 'grid-cols-2' : 'grid-cols-1'">
            <div v-for="(v, index) in videos.slice(0, 4)" :key="v.id" class="overflow-hidden" :class="videos.length === 3 && index === 0 ? 'row-span-2' : ''">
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
      <div v-if="videos.length" class="grid gap-x-3 gap-y-6 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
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
        <li v-for="p in photos" :key="p.id" class="group relative aspect-square overflow-hidden rounded-sm bg-surface-3">
          <a :href="p.streamUrl" target="_blank" rel="noopener" :title="p.title">
            <img :src="p.thumbnailUrl ?? p.streamUrl" :alt="p.title" loading="lazy" class="h-full w-full object-cover">
          </a>
          <button
            type="button"
            class="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white opacity-0 transition group-hover:opacity-100 focus:opacity-100"
            :aria-label="$t('common.delete')"
            @click="removePhoto(p)"
          >
            <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M6 6l12 12M18 6L6 18" /></svg>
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
  </div>
</template>
