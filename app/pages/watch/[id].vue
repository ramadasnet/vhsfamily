<script setup lang="ts">
import type { VideoDTO } from '~~/shared/types'

definePageMeta({ layout: false })

const route = useRoute()
const id = computed(() => route.params.id as string)

const { data, error } = await useFetch<{ video: VideoDTO, related: VideoDTO[] }>(() => `/api/videos/${id.value}`, {
  key: () => `video-${id.value}`,
})
if (error.value) throw createError({ statusCode: 404, statusMessage: 'Video not found', fatal: true })

const video = computed(() => data.value!.video)
const related = computed(() => data.value!.related)
useSeoMeta({ title: () => video.value?.title ?? 'Watch' })

const startAt = computed(() => {
  const p = video.value.progress
  return p && !p.completed && p.positionSec > 5 ? p.positionSec : 0
})

const upNext = computed(() => related.value.find(v => v.createdAt < video.value.createdAt) ?? related.value[0] ?? null)
const showUpNext = ref(false)
const infoOpen = ref(false)
const showChrome = ref(true)
let chromeTimer: ReturnType<typeof setTimeout> | undefined

function onActivity() {
  showChrome.value = true
  clearTimeout(chromeTimer)
  chromeTimer = setTimeout(() => (showChrome.value = false), 3000)
}

let saveTimer: ReturnType<typeof setTimeout> | undefined
function saveProgress(position: number, duration: number) {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    $fetch(`/api/videos/${id.value}/progress`, { method: 'POST', body: { positionSec: position, durationSec: duration } }).catch(() => {})
  }, 300)
}

function onEnded() {
  if (upNext.value) showUpNext.value = true
}

// --- edit / delete ------------------------------------------------------------
const editing = ref(false)
const editTitle = ref('')
const editDescription = ref('')
const saving = ref(false)
function openEdit() {
  editTitle.value = video.value.title
  editDescription.value = video.value.description ?? ''
  editing.value = true
}
async function saveEdit() {
  saving.value = true
  try {
    data.value!.video = await $fetch<VideoDTO>(`/api/videos/${id.value}`, {
      method: 'PATCH',
      body: { title: editTitle.value, description: editDescription.value || null },
    })
    editing.value = false
  } finally {
    saving.value = false
  }
}
const confirmingDelete = ref(false)
async function remove() {
  const albumId = video.value.albumId
  await $fetch(`/api/videos/${id.value}`, { method: 'DELETE' })
  await navigateTo(`/albums/${albumId}`)
}

onMounted(onActivity)
onBeforeUnmount(() => {
  clearTimeout(chromeTimer)
  clearTimeout(saveTimer)
})
</script>

<template>
  <div class="fixed inset-0 bg-black text-white" @mousemove="onActivity" @touchstart.passive="onActivity">
    <VideoPlayer
      :key="video.id"
      :video="video"
      :start-at="startAt"
      autoplay
      @progress="saveProgress"
      @ended="onEnded"
    />

    <!-- Top chrome -->
    <div
      class="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between bg-gradient-to-b from-black/80 to-transparent p-4 transition-opacity duration-300 md:p-6"
      :class="showChrome ? 'opacity-100' : 'opacity-0'"
    >
      <div class="pointer-events-auto flex items-center gap-4">
        <NuxtLink :to="`/albums/${video.albumId}`" class="rounded-full bg-black/40 p-2 transition hover:bg-white/20" aria-label="Back">
          <svg class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M15 6l-6 6 6 6" /></svg>
        </NuxtLink>
        <div>
          <p class="text-[11px] font-bold uppercase tracking-widest text-white/60">{{ video.albumName }}</p>
          <h1 class="text-lg font-bold drop-shadow md:text-2xl">{{ video.title }}</h1>
        </div>
      </div>
      <div class="pointer-events-auto flex items-center gap-2">
        <button type="button" class="rounded-full bg-black/40 p-2 transition hover:bg-white/20" aria-label="Details" @click="infoOpen = true">
          <svg class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
        </button>
      </div>
    </div>

    <!-- Up next -->
    <Transition name="fade">
      <div v-if="showUpNext && upNext" class="absolute bottom-24 right-4 z-30 w-80 rounded-md border border-white/10 bg-black/90 p-3 shadow-2xl md:right-8">
        <p class="text-[11px] font-bold uppercase tracking-widest text-white/50">Up next</p>
        <NuxtLink :to="`/watch/${upNext.id}`" class="mt-2 flex gap-3" @click="showUpNext = false">
          <div class="h-16 w-28 shrink-0 overflow-hidden rounded-sm bg-surface-3">
            <img v-if="upNext.thumbnailUrl" :src="upNext.thumbnailUrl" alt="" class="h-full w-full object-cover">
          </div>
          <div class="min-w-0">
            <p class="truncate font-semibold">{{ upNext.title }}</p>
            <p class="text-xs text-white/60">{{ formatDuration(upNext.durationSec) }}</p>
          </div>
        </NuxtLink>
        <div class="mt-3 flex justify-end gap-2">
          <button type="button" class="px-3 py-1 text-xs font-semibold text-white/60 hover:text-white" @click="showUpNext = false">Dismiss</button>
          <NuxtLink :to="`/watch/${upNext.id}`" class="rounded-sm bg-white px-3 py-1 text-xs font-bold text-black">Play</NuxtLink>
        </div>
      </div>
    </Transition>

    <!-- Details drawer -->
    <UiModal :open="infoOpen" size="md" @close="infoOpen = false">
      <template #header>
        <div>
          <p class="text-[11px] font-bold uppercase tracking-widest text-white/50">{{ video.albumName }}</p>
          <h2 class="text-xl font-bold">{{ video.title }}</h2>
        </div>
      </template>
      <dl class="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
        <div><dt class="text-white/50">Recorded</dt><dd>{{ formatDate(video.recordedAt ?? video.createdAt, { dateStyle: 'long' }) }}</dd></div>
        <div><dt class="text-white/50">Duration</dt><dd>{{ formatDuration(video.durationSec) || '—' }}</dd></div>
        <div><dt class="text-white/50">Resolution</dt><dd>{{ video.width && video.height ? `${video.width}×${video.height}` : '—' }}</dd></div>
        <div><dt class="text-white/50">Size</dt><dd>{{ formatBytes(video.sizeBytes) }}</dd></div>
        <div><dt class="text-white/50">Added by</dt><dd>{{ video.uploadedByName }}</dd></div>
        <div><dt class="text-white/50">Source</dt><dd class="capitalize">{{ video.source.replace('_', ' ') }}</dd></div>
      </dl>
      <p v-if="video.description" class="mt-4 whitespace-pre-line text-sm text-white/85">{{ video.description }}</p>
      <div class="mt-6 flex flex-wrap gap-2">
        <button type="button" class="rounded-sm bg-white/10 px-4 py-2 text-sm font-semibold hover:bg-white/20" @click="openEdit">Edit details</button>
        <a :href="video.streamUrl" download class="rounded-sm bg-white/10 px-4 py-2 text-sm font-semibold hover:bg-white/20">Download</a>
        <button type="button" class="ml-auto rounded-sm px-4 py-2 text-sm font-semibold text-red-300 hover:bg-red-500/20" @click="confirmingDelete = true">Delete video</button>
      </div>

      <div v-if="related.length" class="mt-6">
        <p class="mb-2 text-[11px] font-bold uppercase tracking-widest text-white/50">More from this album</p>
        <div class="grid gap-2 sm:grid-cols-2">
          <NuxtLink v-for="r in related.slice(0, 6)" :key="r.id" :to="`/watch/${r.id}`" class="flex gap-3 rounded-sm p-1 hover:bg-white/10" @click="infoOpen = false">
            <div class="h-12 w-20 shrink-0 overflow-hidden rounded-sm bg-surface-3">
              <img v-if="r.thumbnailUrl" :src="r.thumbnailUrl" alt="" class="h-full w-full object-cover">
            </div>
            <div class="min-w-0">
              <p class="truncate text-sm font-semibold">{{ r.title }}</p>
              <p class="text-xs text-white/60">{{ formatDuration(r.durationSec) }}</p>
            </div>
          </NuxtLink>
        </div>
      </div>
    </UiModal>

    <UiModal :open="editing" title="Edit video" size="sm" @close="editing = false">
      <form class="space-y-3" @submit.prevent="saveEdit">
        <input v-model="editTitle" type="text" maxlength="120" required class="w-full rounded-sm border border-white/15 bg-black/40 px-3 py-2 outline-none focus:border-white/60">
        <textarea v-model="editDescription" rows="4" maxlength="1000" placeholder="Description" class="w-full resize-none rounded-sm border border-white/15 bg-black/40 px-3 py-2 text-sm outline-none focus:border-white/60" />
      </form>
      <template #footer>
        <button type="button" class="px-4 py-2 text-sm font-semibold text-white/70 hover:text-white" @click="editing = false">Cancel</button>
        <button type="button" class="rounded-sm bg-white px-4 py-2 text-sm font-bold text-black hover:bg-white/80 disabled:opacity-50" :disabled="saving || !editTitle.trim()" @click="saveEdit">Save</button>
      </template>
    </UiModal>

    <UiModal :open="confirmingDelete" title="Delete video?" size="sm" @close="confirmingDelete = false">
      <p class="text-sm text-white/80">This permanently deletes <strong>{{ video.title }}</strong>. This cannot be undone.</p>
      <template #footer>
        <button type="button" class="px-4 py-2 text-sm font-semibold text-white/70 hover:text-white" @click="confirmingDelete = false">Cancel</button>
        <button type="button" class="rounded-sm bg-brand px-4 py-2 text-sm font-bold hover:bg-brand-dark" @click="remove">Delete</button>
      </template>
    </UiModal>
  </div>
</template>
