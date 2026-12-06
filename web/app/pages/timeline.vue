<script setup lang="ts">
import type { TimelineEntry } from '~~/shared/types'

const { t, date } = useI18n()
useSeoMeta({ title: () => t('nav.timeline') })
const { data, status, error, refresh } = await useFetch('/api/timeline', { lazy: true })

const months = computed(() => {
  const periods = new Map<string, { timestamp: number, albums: Map<string, { name: string, entries: TimelineEntry[] }> }>()
  for (const entry of data.value ?? []) {
    const key = new Date(entry.timestamp).toISOString().slice(0, 7)
    let month = periods.get(key)
    if (!month) {
      month = { timestamp: entry.timestamp, albums: new Map() }
      periods.set(key, month)
    }
    let album = month.albums.get(entry.albumId)
    if (!album) {
      album = { name: entry.albumName, entries: [] }
      month.albums.set(entry.albumId, album)
    }
    if (entry.media) album.entries.push(entry)
  }
  return periods
})
</script>

<template>
  <div class="mx-auto max-w-5xl px-4 pb-20 pt-8 sm:px-8 md:pt-12">
    <header class="relative overflow-hidden rounded-sm border border-ink/15 bg-surface-2 px-6 py-8 sm:px-10 sm:py-10">
      <div class="absolute inset-y-0 left-0 w-1 bg-brand" aria-hidden="true" />
      <p class="eyebrow flex items-center gap-2 text-brand"><span class="size-2 rounded-full bg-brand" aria-hidden="true" /> {{ $t('timeline.archive') }}</p>
      <h1 class="mt-2 text-4xl sm:text-6xl">{{ $t('nav.timeline') }}</h1>
      <p class="mt-3 max-w-lg text-sm leading-relaxed text-muted sm:text-base">{{ $t('timeline.description') }}</p>
    </header>

    <div v-if="status === 'pending' && !data" role="status" class="mt-8">
      <p class="mb-4 text-sm text-muted">{{ $t('timeline.loading') }}</p>
      <div aria-hidden="true" class="h-24 rounded-sm border border-ink/10 bg-surface-3 motion-safe:animate-pulse" />
    </div>
    <div v-else-if="error" class="mt-8 rounded-sm border border-brand/30 bg-surface-2 p-6">
      <p role="alert">{{ $t('timeline.error') }}</p>
      <button type="button" class="mt-3 font-semibold text-brand underline" @click="refresh()">{{ $t('timeline.retry') }}</button>
    </div>
    <div v-else-if="!months.size" class="mt-8 rounded-sm border border-dashed border-ink/20 p-8 text-center sm:p-12">
      <h2 class="text-2xl">{{ $t('timeline.empty') }}</h2>
      <p class="mt-2 text-sm text-muted">{{ $t('timeline.emptyHint') }}</p>
      <NuxtLink to="/upload" class="mt-5 inline-block rounded-sm bg-brand px-4 py-2 text-sm font-bold text-white hover:bg-brand-dark">
        {{ $t('nav.upload') }}
      </NuxtLink>
    </div>

    <div v-else class="ml-2 mt-10 space-y-9 border-l border-brand/25 sm:ml-3">
      <section v-for="[key, month] in months" :key="key" :aria-labelledby="`timeline-${key}`" class="relative pl-5 sm:pl-9">
        <span class="absolute top-2 -left-[5px] size-[9px] rounded-full bg-brand ring-4 ring-surface" aria-hidden="true" />
        <h2 :id="`timeline-${key}`" class="mb-4 text-2xl first-letter:uppercase sm:text-3xl">{{ date(month.timestamp, { month: 'long', year: 'numeric', timeZone: 'UTC' }) }}</h2>
        <div class="space-y-4">
          <article v-for="[albumId, album] in month.albums" :key="albumId" class="rounded-sm border border-ink/15 bg-surface-2">
            <h3 class="break-words border-b border-ink/10 bg-surface-3/40 px-4 py-3 text-xl sm:px-5">
              <NuxtLink :to="`/albums/${albumId}`" class="hover:text-brand hover:underline">{{ album.name }} <span class="ml-1 text-sm text-brand" aria-hidden="true">↗</span></NuxtLink>
            </h3>
            <p v-if="!album.entries.length" class="px-4 py-4 text-sm text-muted sm:px-5">{{ $t('timeline.emptyAlbum') }}</p>
            <ul v-else class="divide-y divide-ink/10">
              <li v-for="{ media, timestamp } in album.entries" :key="media?.id" class="flex items-start gap-3 px-4 py-3 sm:items-center sm:gap-4 sm:px-5">
                <template v-if="media">
                  <div class="flex aspect-[4/3] w-12 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-surface-3 text-sage sm:w-16">
                    <img v-if="media.thumbnailUrl" :src="media.thumbnailUrl" alt="" loading="lazy" class="size-full object-cover">
                    <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" class="size-5" aria-hidden="true">
                      <path v-if="media.mediaType === 'photo'" d="M3 4h18v16H3zM3 17l5-5 4 4 4-6 5 7" />
                      <path v-else d="M3 5h18v14H3zM10 9v6l5-3z" />
                    </svg>
                  </div>
                  <div class="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div class="min-w-0">
                      <NuxtLink
                        :to="media.mediaType === 'photo' ? { path: `/albums/${albumId}`, query: { photo: media.id } } : `/watch/${media.id}`"
                        class="break-words text-sm font-bold hover:text-brand hover:underline"
                      >{{ media.title }}</NuxtLink>
                      <div class="mt-0.5 text-xs text-muted">
                        {{ $t(media.mediaType === 'photo' ? 'timeline.photo' : 'timeline.video') }} ·
                        <time :datetime="new Date(timestamp).toISOString()">{{ date(timestamp, { day: 'numeric', month: 'short', timeZone: 'UTC' }) }}</time>
                      </div>
                    </div>
                    <MediaLocationLink v-if="media.location" :location="media.location" class="sm:max-w-[55%]" />
                  </div>
                </template>
              </li>
            </ul>
          </article>
        </div>
      </section>
    </div>
  </div>
</template>
