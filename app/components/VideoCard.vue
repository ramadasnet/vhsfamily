<script setup lang="ts">
import type { VideoDTO } from '~~/shared/types'

const props = defineProps<{
  video: VideoDTO
  showAlbum?: boolean
}>()

const progressPct = computed(() => {
  const p = props.video.progress
  if (!p || !p.durationSec) return 0
  return Math.min(100, Math.round((p.positionSec / p.durationSec) * 100))
})
</script>

<template>
  <NuxtLink
    :to="`/watch/${video.id}`"
    class="group relative block w-[68vw] shrink-0 snap-start rounded-sm border border-ink/15 bg-surface-2 p-2 shadow-sm transition duration-200 hover:-translate-y-1 hover:border-brand/40 sm:w-[36vw] md:w-[27vw] lg:w-[21vw] xl:w-[18vw]"
  >
    <div
      class="relative aspect-video overflow-hidden bg-surface-3"
    >
      <img
        v-if="video.thumbnailUrl"
        :src="video.thumbnailUrl"
        :alt="video.title"
        loading="lazy"
        class="h-full w-full object-cover"
      >
      <div v-else class="flex h-full w-full items-center justify-center bg-surface-3">
        <svg class="h-10 w-10 text-muted" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
      </div>

      <div class="absolute inset-0 flex items-center justify-center opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
        <span class="flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-black shadow-lg">
          <svg class="ml-0.5 h-5 w-5" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
        </span>
      </div>

      <span
        v-if="video.durationSec"
        class="absolute bottom-1.5 right-1.5 rounded-sm bg-black/80 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-white"
      >{{ formatDuration(video.durationSec) }}</span>

      <div v-if="progressPct" class="absolute inset-x-0 bottom-0 h-1 bg-white/20">
        <div class="h-full bg-brand" :style="{ width: `${progressPct}%` }" />
      </div>
    </div>

    <div class="px-1 pb-2 pt-3">
      <p class="truncate font-serif text-lg text-ink">{{ video.title }}</p>
      <p class="mt-1 truncate text-xs text-muted">
        <template v-if="showAlbum">{{ video.albumName }} · </template>{{ $i18n.date(video.recordedAt ?? video.createdAt) }}
      </p>
    </div>
  </NuxtLink>
</template>
