<script setup lang="ts">
import type { AlbumDTO, VideoDTO } from '~~/shared/types'

const route = useRoute()
const id = route.params.id as string

const { data, refresh, error: loadError } = await useFetch<{ album: AlbumDTO, videos: VideoDTO[] }>(`/api/albums/${id}`)
const { t } = useI18n()
if (loadError.value) {
  throw createError({ statusCode: 404, statusMessage: 'Album not found', fatal: true })
}

const album = computed(() => data.value!.album)
const videos = computed(() => data.value!.videos)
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
    <section class="relative -mt-16 h-[52vh] min-h-[360px] overflow-hidden md:h-[64vh]">
      <img v-if="album.coverUrl" :src="album.coverUrl" :alt="album.name" class="absolute inset-0 h-full w-full object-cover">
      <div v-else-if="videos.length" class="absolute inset-0 grid grid-cols-3 gap-px opacity-60">
        <img v-for="v in videos.slice(0, 6)" :key="v.id" :src="v.thumbnailUrl ?? ''" alt="" class="h-full w-full object-cover">
      </div>
      <div v-else class="absolute inset-0 bg-gradient-to-br from-brand-dark/40 via-surface to-black" />
      <div class="absolute inset-0 bg-gradient-to-r from-black/90 via-black/50 to-black/10" />
      <div class="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-surface to-transparent" />

      <div class="absolute inset-x-0 bottom-10 px-4 md:px-12">
        <NuxtLink to="/albums" class="mb-3 inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-widest text-white/60 hover:text-white">
          {{ $t('album.allAlbums') }}
        </NuxtLink>
        <h1 class="max-w-3xl text-3xl font-black leading-tight drop-shadow-lg md:text-6xl">{{ album.name }}</h1>
        <p class="mt-2 text-sm text-white/75">
          {{ $t('browse.videosCount', { count: videos.length }) }}
          <template v-if="totalDuration"> · {{ formatDuration(totalDuration) }}</template>
          <template v-if="years"> · {{ years }}</template>
        </p>
        <p v-if="album.description" class="mt-3 max-w-2xl text-white/85">{{ album.description }}</p>

        <div class="mt-5 flex flex-wrap gap-2">
          <NuxtLink
            v-if="videos.length"
            :to="`/watch/${videos[0]!.id}`"
            class="inline-flex items-center gap-2 rounded-sm bg-white px-5 py-2 font-bold text-black transition hover:bg-white/80"
          >
            <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
            {{ $t('common.play') }}
          </NuxtLink>
          <NuxtLink
            :to="{ path: '/upload', query: { album: album.id } }"
            class="inline-flex items-center gap-2 rounded-sm bg-white/20 px-5 py-2 font-semibold backdrop-blur transition hover:bg-white/30"
          >
            {{ $t('album.addVideos') }}
          </NuxtLink>
          <button
            type="button"
            class="inline-flex items-center gap-2 rounded-sm bg-white/20 px-5 py-2 font-semibold backdrop-blur transition hover:bg-white/30 disabled:opacity-60"
            :disabled="generating || !videos.length"
            :title="!videos.length ? $t('album.addVideoFirst') : ''"
            @click="generateCover"
          >
            <span v-if="generating" class="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
            <svg v-else class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l1.8 4.6L18 9.5l-4.2 1.9L12 16l-1.8-4.6L6 9.5l4.2-1.9zM5 17l.9 2.1L8 20l-2.1.9L5 23l-.9-2.1L2 20l2.1-.9zM19 15l.7 1.6 1.6.7-1.6.7L19 19.6l-.7-1.6-1.6-.7 1.6-.7z" /></svg>
            {{ generating ? $t('album.generating') : album.coverUrl ? $t('album.regenerateCover') : $t('album.generateCover') }}
          </button>
          <button type="button" class="rounded-sm bg-white/10 px-4 py-2 font-semibold transition hover:bg-white/20" @click="openEdit">{{ $t('common.edit') }}</button>
          <button type="button" class="rounded-sm bg-white/10 px-4 py-2 font-semibold text-red-200 transition hover:bg-red-500/30" @click="confirmingDelete = true">{{ $t('common.delete') }}</button>
        </div>
        <p v-if="coverError" class="mt-3 max-w-xl rounded-sm border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">{{ coverError }}</p>
        <p v-if="coverStale" class="mt-3 text-xs text-white/50">{{ $t('album.coverStale') }}</p>
      </div>
    </section>

    <!-- Videos -->
    <section class="px-4 pt-6 md:px-12">
      <div v-if="videos.length" class="grid gap-x-3 gap-y-6 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
        <VideoCard v-for="v in videos" :key="v.id" :video="v" class="!w-full" />
      </div>
      <div v-else class="rounded-md border border-dashed border-white/15 p-12 text-center text-white/60">
        {{ $t('album.empty') }}
        <NuxtLink :to="{ path: '/upload', query: { album: album.id } }" class="text-white underline">{{ $t('album.uploadFirst') }}</NuxtLink>
      </div>
    </section>

    <!-- Coming soon: AI story -->
    <section class="mx-4 mt-12 rounded-md border border-white/10 bg-gradient-to-r from-white/[0.04] to-transparent p-6 md:mx-12">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p class="text-[11px] font-bold uppercase tracking-widest text-amber-300">{{ $t('album.comingSoon') }}</p>
          <h2 class="text-xl font-bold">{{ $t('album.storyTitle') }}</h2>
          <p class="mt-1 max-w-xl text-sm text-white/65">
            {{ $t('album.storyText') }}
          </p>
        </div>
        <button type="button" class="rounded-sm border border-white/30 px-4 py-2 text-sm font-semibold transition hover:border-white" @click="requestStory">
          {{ $t('album.generateStory') }}
        </button>
      </div>
      <p v-if="storyMessage" class="mt-3 text-sm text-amber-200">{{ storyMessage }}</p>
    </section>

    <UiModal :open="editing" :title="$t('album.editTitle')" size="sm" @close="editing = false">
      <form class="space-y-3" @submit.prevent="saveEdit">
        <input v-model="editName" type="text" maxlength="80" required class="w-full rounded-sm border border-white/15 bg-black/40 px-3 py-2 outline-none focus:border-white/60">
        <textarea v-model="editDescription" rows="3" maxlength="500" class="w-full resize-none rounded-sm border border-white/15 bg-black/40 px-3 py-2 text-sm outline-none focus:border-white/60" :placeholder="$t('album.descriptionPlaceholder')" />
      </form>
      <template #footer>
        <button type="button" class="px-4 py-2 text-sm font-semibold text-white/70 hover:text-white" @click="editing = false">{{ $t('common.cancel') }}</button>
        <button type="button" class="rounded-sm bg-white px-4 py-2 text-sm font-bold text-black hover:bg-white/80 disabled:opacity-50" :disabled="saving || !editName.trim()" @click="saveEdit">{{ $t('common.save') }}</button>
      </template>
    </UiModal>

    <UiModal :open="confirmingDelete" :title="$t('album.deleteTitle')" size="sm" @close="confirmingDelete = false">
      <p class="text-sm text-white/80">
        {{ $t('album.deleteText', { name: album.name, count: videos.length, videos: $t('common.videos', { count: videos.length }) }) }}
      </p>
      <template #footer>
        <button type="button" class="px-4 py-2 text-sm font-semibold text-white/70 hover:text-white" @click="confirmingDelete = false">{{ $t('common.cancel') }}</button>
        <button type="button" class="rounded-sm bg-brand px-4 py-2 text-sm font-bold hover:bg-brand-dark" @click="remove">{{ $t('album.deleteConfirm') }}</button>
      </template>
    </UiModal>
  </div>
</template>
