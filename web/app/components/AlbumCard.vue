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
    class="group relative block shrink-0 snap-start rounded-sm border border-ink/15 bg-surface-2 p-2 shadow-sm transition duration-200 hover:-translate-y-1 hover:border-brand/40"
    :class="wide ? 'w-full' : 'w-[68vw] sm:w-[36vw] md:w-[27vw] lg:w-[21vw] xl:w-[18vw]'"
  >
    <div class="relative aspect-[4/3] overflow-hidden bg-surface-3">
      <img
        v-if="album.coverUrl"
        :src="album.coverUrl"
        :alt="album.name"
        loading="lazy"
        class="h-full w-full object-cover"
      >
      <div v-else-if="videos?.length" class="grid h-full w-full gap-px" :class="videos.length > 1 ? 'grid-cols-2' : 'grid-cols-1'">
        <div v-for="(v, index) in videos.slice(0, 4)" :key="v.id" class="overflow-hidden bg-surface-2" :class="videos.length === 3 && index === 0 ? 'row-span-2' : ''">
          <img v-if="v.thumbnailUrl" :src="v.thumbnailUrl" :alt="v.title" class="h-full w-full object-cover" loading="lazy">
        </div>
      </div>
      <div v-else class="flex h-full w-full items-center justify-center bg-surface-3">
        <svg class="h-12 w-12 text-sage" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><path d="M4 7a2 2 0 012-2h3l2 2h7a2 2 0 012 2v8a2 2 0 01-2 2H6a2 2 0 01-2-2z" /></svg>
      </div>

      <div v-if="album.coverStatus === 'generating'" class="absolute right-2 top-2 flex items-center gap-1.5 rounded-sm bg-surface-2/95 px-2 py-1 text-[11px] font-semibold text-ink">
        <span class="h-2 w-2 animate-pulse rounded-full bg-brand" /> {{ $t('browse.paintingCover') }}
      </div>
    </div>
    <div class="px-1 pb-2 pt-3">
      <h3 class="truncate text-xl text-ink">{{ album.name }}</h3>
      <p class="mt-1 text-xs text-muted">{{ $t('browse.videosCount', { count: album.videoCount }) }}</p>
    </div>
  </NuxtLink>
</template>
