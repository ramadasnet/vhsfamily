<script setup lang="ts">
import type { HomeFeed } from '~~/shared/types'

useSeoMeta({ title: 'Home' })

const { data: feed, pending, refresh } = await useFetch<HomeFeed>('/api/home')
const { family } = useMe()

const isEmpty = computed(() => !!feed.value && feed.value.recentlyAdded.length === 0)
const albumsWithVideos = computed(() => feed.value?.albums.filter(a => a.videos.length > 0) ?? [])
const emptyAlbums = computed(() => feed.value?.albums.filter(a => a.videos.length === 0) ?? [])

onMounted(() => {
  // Pick up covers that finished generating while we were away.
  const t = setInterval(() => {
    if (feed.value?.albums.some(a => a.coverStatus === 'generating')) refresh()
  }, 8000)
  onBeforeUnmount(() => clearInterval(t))
})
</script>

<template>
  <div>
    <template v-if="feed && !isEmpty">
      <HeroBanner v-if="feed.featured" :video="feed.featured" />

      <div class="relative z-10" :class="feed.featured ? '-mt-24' : 'pt-6'">
        <MediaRow v-if="feed.continueWatching.length" title="Continue watching">
          <VideoCard v-for="v in feed.continueWatching" :key="v.id" :video="v" show-album />
        </MediaRow>

        <MediaRow title="Albums" to="/albums">
          <AlbumCard v-for="a in feed.albums" :key="a.id" :album="a" :videos="a.videos" />
          <NuxtLink
            to="/upload"
            class="flex w-[60vw] shrink-0 snap-start items-center justify-center rounded-sm border-2 border-dashed border-white/20 text-sm font-semibold text-white/60 transition hover:border-white/60 hover:text-white sm:w-[40vw] md:w-[30vw] lg:w-[23vw] xl:w-[19vw]"
            style="aspect-ratio: 16/9"
          >
            + New album
          </NuxtLink>
        </MediaRow>

        <MediaRow title="Recently added">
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

        <MediaRow v-if="emptyAlbums.length" title="Waiting for their first video" subtitle="Empty albums">
          <AlbumCard v-for="a in emptyAlbums" :key="a.id" :album="a" />
        </MediaRow>
      </div>
    </template>

    <div v-else-if="feed && isEmpty" class="mx-auto flex max-w-2xl flex-col items-center px-6 pb-24 pt-20 text-center">
      <div class="mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-brand/20 text-brand">
        <svg class="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="6" width="14" height="12" rx="2" /><path d="M17 10l4-2v8l-4-2z" /></svg>
      </div>
      <h1 class="text-3xl font-black md:text-4xl">Welcome to {{ family?.name ?? 'your family' }}</h1>
      <p class="mt-3 text-white/70">
        Your library is empty. Upload your first video or import from Google Photos and we'll turn it into a movie night.
      </p>
      <div class="mt-8 flex flex-wrap justify-center gap-3">
        <NuxtLink to="/upload" class="rounded-sm bg-white px-6 py-2.5 font-bold text-black transition hover:bg-white/80">Upload videos</NuxtLink>
        <NuxtLink to="/import/google-photos" class="rounded-sm bg-white/20 px-6 py-2.5 font-semibold transition hover:bg-white/30">Import from Google Photos</NuxtLink>
        <NuxtLink to="/family" class="rounded-sm border border-white/30 px-6 py-2.5 font-semibold transition hover:border-white">Invite family</NuxtLink>
      </div>
    </div>

    <div v-else-if="pending" class="flex h-[60vh] items-center justify-center">
      <span class="h-12 w-12 animate-spin rounded-full border-4 border-white/20 border-t-brand" />
    </div>
  </div>
</template>
