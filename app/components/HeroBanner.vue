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
  <section class="relative -mt-16 h-[62vh] min-h-[420px] w-full overflow-hidden md:h-[78vh]">
    <img
      v-if="video.thumbnailUrl"
      :src="video.thumbnailUrl"
      :alt="video.title"
      class="absolute inset-0 h-full w-full object-cover"
    >
    <div v-else class="absolute inset-0 bg-gradient-to-br from-brand-dark/60 via-surface to-black" />

    <div class="absolute inset-0 bg-gradient-to-r from-black/85 via-black/40 to-transparent" />
    <div class="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-surface to-transparent" />

    <div class="absolute inset-x-0 bottom-[14%] px-4 md:px-12">
      <p class="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-white/70">
        {{ resume ? $t('browse.continueWatching') : $t('browse.newestMemory') }} · {{ video.albumName }}
      </p>
      <h1 class="max-w-3xl text-3xl font-black leading-tight drop-shadow-lg md:text-6xl">
        {{ video.title }}
      </h1>
      <div class="mt-3 flex items-center gap-2 text-sm text-white/80">
        <span v-for="(m, i) in meta" :key="i" class="after:mx-2 after:text-white/40 after:content-['•'] last:after:content-none">{{ m }}</span>
      </div>
      <p v-if="video.description" class="mt-3 line-clamp-3 max-w-xl text-sm text-white/90 md:text-base">
        {{ video.description }}
      </p>
      <div class="mt-6 flex flex-wrap gap-3">
        <NuxtLink
          :to="`/watch/${video.id}`"
          class="inline-flex items-center gap-2 rounded-sm bg-white px-6 py-2.5 text-base font-bold text-black transition hover:bg-white/80"
        >
          <svg class="h-6 w-6" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
          {{ resume ? $t('browse.resumeFrom', { time: formatDuration(resume) }) : $t('common.play') }}
        </NuxtLink>
        <NuxtLink
          :to="`/albums/${video.albumId}`"
          class="inline-flex items-center gap-2 rounded-sm bg-white/25 px-6 py-2.5 text-base font-semibold text-white backdrop-blur transition hover:bg-white/35"
        >
          <svg class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
          {{ $t('browse.openAlbum') }}
        </NuxtLink>
      </div>
    </div>
  </section>
</template>
