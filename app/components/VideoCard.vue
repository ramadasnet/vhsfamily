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
    class="group relative block w-[42vw] shrink-0 snap-start sm:w-[30vw] md:w-[22vw] lg:w-[17vw] xl:w-[14.5vw]"
  >
    <div
      class="relative aspect-video overflow-hidden rounded-sm bg-surface-3 shadow-md ring-0 ring-white/60 transition duration-300 ease-out group-hover:z-10 group-hover:scale-[1.08] group-hover:shadow-2xl group-hover:shadow-black/70 group-hover:ring-2"
    >
      <img
        v-if="video.thumbnailUrl"
        :src="video.thumbnailUrl"
        :alt="video.title"
        loading="lazy"
        class="h-full w-full object-cover"
      >
      <div v-else class="flex h-full w-full items-center justify-center bg-gradient-to-br from-surface-3 to-black">
        <svg class="h-10 w-10 text-white/30" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
      </div>

      <div class="absolute inset-0 bg-gradient-to-t from-black/80 via-black/0 to-black/0 opacity-70 transition group-hover:opacity-90" />

      <div class="absolute inset-0 flex items-center justify-center opacity-0 transition group-hover:opacity-100">
        <span class="flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-black shadow-lg">
          <svg class="ml-0.5 h-5 w-5" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
        </span>
      </div>

      <span
        v-if="video.durationSec"
        class="absolute bottom-1.5 right-1.5 rounded-sm bg-black/80 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums"
      >{{ formatDuration(video.durationSec) }}</span>

      <div v-if="progressPct" class="absolute inset-x-0 bottom-0 h-1 bg-white/20">
        <div class="h-full bg-brand" :style="{ width: `${progressPct}%` }" />
      </div>
    </div>

    <div class="mt-2 px-0.5">
      <p class="truncate text-sm font-medium text-white/90">{{ video.title }}</p>
      <p class="truncate text-xs text-muted">
        <template v-if="showAlbum">{{ video.albumName }} · </template>{{ $i18n.date(video.recordedAt ?? video.createdAt) }}
      </p>
    </div>
  </NuxtLink>
</template>
