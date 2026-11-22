<script setup lang="ts">
import type { HomeFeed } from '~~/shared/types'

const { t } = useI18n()
useSeoMeta({ title: () => t('browse.title') })

const { data: feed, pending, refresh } = await useFetch<HomeFeed>('/api/home')
const { family } = useMe()

const isEmpty = computed(() => !!feed.value && feed.value.recentlyAdded.length === 0)
const albumsWithVideos = computed(() => feed.value?.albums.filter(a => a.videos.length > 0) ?? [])
const emptyAlbums = computed(() => feed.value?.albums.filter(a => a.videos.length === 0) ?? [])

onMounted(() => {
  // Pick up covers that finished generating while we were away.
  const timer = setInterval(() => {
    if (feed.value?.albums.some(a => a.coverStatus === 'generating')) refresh()
  }, 8000)
  onBeforeUnmount(() => clearInterval(timer))
})
</script>

<template>
  <div class="pt-7">
    <div class="flex flex-wrap items-end justify-between gap-4 px-4 md:px-12">
      <div>
        <p class="eyebrow">{{ $t('browse.yourFamilySpace') }}</p>
        <h1 v-if="!feed?.featured" class="mt-2 text-3xl">{{ family?.name ?? $t('browse.title') }}</h1>
        <p v-else class="mt-2 font-serif text-2xl">{{ family?.name }}</p>
      </div>
      <NuxtLink to="/upload" class="button-secondary">{{ $t('browse.uploadVideos') }} <span aria-hidden="true">+</span></NuxtLink>
    </div>
    <template v-if="feed && !isEmpty">
      <HeroBanner v-if="feed.featured" :video="feed.featured" />

      <div class="pb-4">
        <MediaRow v-if="feed.continueWatching.length" :title="$t('browse.continueWatching')">
          <VideoCard v-for="v in feed.continueWatching" :key="v.id" :video="v" show-album />
        </MediaRow>

        <MediaRow :title="$t('browse.albums')" to="/albums">
          <AlbumCard v-for="a in feed.albums" :key="a.id" :album="a" :videos="a.videos" />
          <NuxtLink
            to="/upload"
            class="flex min-h-48 w-[68vw] shrink-0 snap-start items-center justify-center rounded-sm border border-dashed border-ink/30 text-sm font-semibold text-muted transition hover:border-brand hover:text-brand sm:w-[36vw] md:w-[27vw] lg:w-[21vw] xl:w-[18vw]"
          >
            {{ $t('browse.newAlbum') }}
          </NuxtLink>
        </MediaRow>

        <MediaRow :title="$t('browse.recentlyAdded')">
          <VideoCard v-for="v in feed.recentlyAdded" :key="v.id" :video="v" show-album />
        </MediaRow>

        <MediaRow
          v-for="a in albumsWithVideos"
          :key="a.id"
          :title="a.name"
          :to="`/albums/${a.id}`"
          :subtitle="a.description ?? undefined"
        >
          <VideoCard v-for="v in a.videos" :key="v.id" :video="v" />
        </MediaRow>

        <MediaRow v-if="emptyAlbums.length" :title="$t('browse.waitingFirst')" :subtitle="$t('browse.emptyAlbums')">
          <AlbumCard v-for="a in emptyAlbums" :key="a.id" :album="a" />
        </MediaRow>
      </div>
    </template>

    <div v-else-if="feed && isEmpty" class="mx-auto flex max-w-2xl flex-col items-center px-6 pb-24 pt-20 text-center">
      <div class="mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-brand/20 text-brand">
        <svg class="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="6" width="14" height="12" rx="2" /><path d="M17 10l4-2v8l-4-2z" /></svg>
      </div>
      <h2 class="text-3xl md:text-4xl">{{ $t('browse.welcome', { family: family?.name ?? $t('browse.welcomeFallback') }) }}</h2>
      <p class="mt-3 text-muted">
        {{ $t('browse.emptyText') }}
      </p>
      <div class="mt-8 flex flex-wrap justify-center gap-3">
        <NuxtLink to="/upload" class="rounded-sm bg-brand px-6 py-2.5 font-bold text-white transition hover:bg-brand-dark">{{ $t('browse.uploadVideos') }}</NuxtLink>
        <NuxtLink to="/import/google-photos" class="rounded-sm bg-ink/5 px-6 py-2.5 font-semibold transition hover:bg-ink/5">{{ $t('browse.importPhotos') }}</NuxtLink>
        <NuxtLink to="/family" class="rounded-sm border border-ink/30 px-6 py-2.5 font-semibold transition hover:border-ink">{{ $t('browse.inviteFamily') }}</NuxtLink>
      </div>
    </div>

    <div v-else-if="pending" class="flex h-[60vh] items-center justify-center">
      <span class="h-12 w-12 animate-spin rounded-full border-4 border-ink/20 border-t-brand" />
    </div>
  </div>
</template>
