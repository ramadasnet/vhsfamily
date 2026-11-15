<script setup lang="ts">
import type { AlbumDTO, VideoDTO } from '~~/shared/types'

defineProps<{
  album: AlbumDTO
  /** Fallback thumbnails when no AI cover exists yet. */
  videos?: VideoDTO[]
  wide?: boolean
}>()
</script>

<template>
  <NuxtLink
    :to="`/albums/${album.id}`"
    class="group relative block shrink-0 snap-start"
    :class="wide ? 'w-full' : 'w-[60vw] sm:w-[40vw] md:w-[30vw] lg:w-[23vw] xl:w-[19vw]'"
  >
    <div class="relative aspect-video overflow-hidden rounded-sm bg-surface-3 shadow-md transition duration-300 group-hover:scale-[1.04] group-hover:shadow-2xl group-hover:shadow-black/70">
      <img
        v-if="album.coverUrl"
        :src="album.coverUrl"
        :alt="album.name"
        loading="lazy"
        class="h-full w-full object-cover"
      >
      <div v-else-if="videos?.length" class="grid h-full w-full grid-cols-2 grid-rows-2 gap-px">
        <div v-for="v in videos.slice(0, 4)" :key="v.id" class="overflow-hidden bg-surface-2">
          <img v-if="v.thumbnailUrl" :src="v.thumbnailUrl" :alt="v.title" class="h-full w-full object-cover" loading="lazy">
        </div>
      </div>
      <div v-else class="flex h-full w-full items-center justify-center bg-gradient-to-br from-surface-3 to-black">
        <svg class="h-10 w-10 text-white/30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 7a2 2 0 012-2h3l2 2h7a2 2 0 012 2v8a2 2 0 01-2 2H6a2 2 0 01-2-2z" /></svg>
      </div>

      <div class="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent" />

      <div v-if="album.coverStatus === 'generating'" class="absolute right-2 top-2 flex items-center gap-1.5 rounded-sm bg-black/70 px-2 py-1 text-[11px] font-semibold">
        <span class="h-2 w-2 animate-pulse rounded-full bg-brand" /> {{ $t('browse.paintingCover') }}
      </div>

      <div class="absolute inset-x-0 bottom-0 p-3">
        <h3 class="truncate text-base font-bold drop-shadow md:text-lg">{{ album.name }}</h3>
        <p class="text-xs text-white/70">{{ $t('browse.videosCount', { count: album.videoCount }) }}</p>
      </div>
    </div>
  </NuxtLink>
</template>
