<script setup lang="ts">
import type { VideoDTO } from '~~/shared/types'

const props = defineProps<{ video: VideoDTO }>()

const resume = computed(() => {
  const p = props.video.progress
  return p && !p.completed && p.positionSec > 5 ? p.positionSec : 0
})

const meta = computed(() =>
  [
    formatYear(props.video.recordedAt ?? props.video.createdAt),
    formatDuration(props.video.durationSec),
    props.video.width && props.video.height ? (props.video.height >= 2160 ? '4K' : props.video.height >= 1080 ? 'HD' : '') : '',
  ].filter(Boolean),
)
</script>

<template>
  <section class="mx-4 my-8 grid items-center gap-6 rounded-lg border border-ink/15 bg-surface-2 p-5 md:mx-12 md:grid-cols-2 md:gap-10 md:p-8">
    <div class="order-2 min-w-0 md:order-1">
      <p class="eyebrow">
        {{ resume ? $t('browse.continueWatching') : $t('browse.newestMemory') }}
      </p>
      <p class="mt-4 text-sm text-muted">{{ video.albumName }}</p>
      <h1 class="mt-2 break-words text-4xl leading-tight lg:text-5xl">{{ video.title }}</h1>
      <div class="mt-4 flex flex-wrap items-center gap-3 text-xs text-muted">
        <span v-for="(m, i) in meta" :key="i">{{ m }}</span>
      </div>
      <p v-if="video.description" class="mt-4 line-clamp-3 max-w-xl text-sm leading-relaxed text-muted">
        {{ video.description }}
      </p>
      <div class="mt-6 flex flex-wrap gap-3">
        <NuxtLink :to="`/watch/${video.id}`" class="button-primary">
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
          {{ resume ? $t('browse.resumeFrom', { time: formatDuration(resume) }) : $t('common.play') }}
        </NuxtLink>
        <NuxtLink :to="`/albums/${video.albumId}`" class="button-secondary">
          {{ $t('browse.openAlbum') }}
          <span aria-hidden="true">↗</span>
        </NuxtLink>
      </div>
    </div>
    <NuxtLink :to="`/watch/${video.id}`" class="group relative order-1 block -rotate-1 border border-ink/15 bg-surface p-2 shadow-sm transition hover:rotate-0 md:order-2" :aria-label="`${$t('common.play')}: ${video.title}`">
      <div class="aspect-video overflow-hidden bg-surface-3">
        <img v-if="video.thumbnailUrl" :src="video.thumbnailUrl" :alt="video.title" class="h-full w-full object-cover">
        <MemoryIllustration v-else />
      </div>
      <span class="absolute inset-0 flex items-center justify-center">
        <span class="flex h-14 w-14 items-center justify-center rounded-full bg-surface-2/95 text-brand shadow-sm transition group-hover:bg-surface">
          <svg class="ml-1 h-6 w-6" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
        </span>
      </span>
    </NuxtLink>
  </section>
</template>
