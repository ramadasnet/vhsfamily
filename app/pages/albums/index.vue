<script setup lang="ts">
import type { AlbumDTO } from '~~/shared/types'

const { t } = useI18n()
useSeoMeta({ title: () => t('albums.title') })

const { data: albums, refresh } = await useFetch<AlbumDTO[]>('/api/albums', { default: () => [] })
const { albumsLeft, limits, usage, refresh: refreshMe } = useMe()

const creating = ref(false)
const name = ref('')
const description = ref('')
const error = ref<string | null>(null)
const busy = ref(false)

async function create() {
  if (!name.value.trim()) return
  busy.value = true
  error.value = null
  try {
    const album = await $fetch<AlbumDTO>('/api/albums', {
      method: 'POST',
      body: { name: name.value, description: description.value },
    })
    creating.value = false
    name.value = ''
    description.value = ''
    await Promise.all([refresh(), refreshMe()])
    await navigateTo(`/albums/${album.id}`)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="px-4 pb-16 pt-8 md:px-12">
    <div class="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 class="text-3xl font-black md:text-4xl">{{ $t('albums.title') }}</h1>
        <p v-if="limits && usage" class="mt-1 text-sm text-muted">
          {{ usage.albums }}<template v-if="limits.maxAlbums !== null"> {{ $t('albums.usageOf', { max: limits.maxAlbums }) }}</template> {{ $t('common.albums', { count: usage.albums }) }}
          <template v-if="limits.maxAlbums === null"> · {{ $t('albums.unlimitedNote') }}</template>
        </p>
      </div>
      <button
        type="button"
        class="rounded-sm bg-white px-5 py-2 font-bold text-black transition hover:bg-white/80 disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="albumsLeft === 0"
        :title="albumsLeft === 0 ? $t('albums.limitTooltip') : ''"
        @click="creating = true"
      >
        {{ $t('albums.newAlbum') }}
      </button>
    </div>

    <div v-if="albumsLeft === 0" class="mb-6 rounded-sm border border-amber-400/40 bg-amber-400/10 p-4 text-sm text-amber-100">
      {{ $t('albums.limitReached', { max: limits?.maxAlbums }) }}
      <NuxtLink to="/family#plan" class="font-semibold underline">{{ $t('common.goPremium') }}</NuxtLink> {{ $t('albums.premiumForUnlimited') }}
    </div>

    <div v-if="albums.length" class="grid gap-x-3 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      <AlbumCard v-for="a in albums" :key="a.id" :album="a" wide />
    </div>
    <div v-else class="rounded-md border border-dashed border-white/15 p-12 text-center text-white/60">
      {{ $t('albums.empty') }}
      <NuxtLink to="/upload" class="text-white underline">{{ $t('albums.uploadVideo') }}</NuxtLink>
      {{ $t('albums.emptyTail') }}
    </div>

    <UiModal :open="creating" :title="$t('albums.modalTitle')" size="sm" @close="creating = false">
      <form class="space-y-3" @submit.prevent="create">
        <input
          v-model="name"
          type="text"
          :placeholder="$t('albums.namePlaceholder')"
          maxlength="80"
          required
          autofocus
          class="w-full rounded-sm border border-white/15 bg-black/40 px-3 py-2 outline-none placeholder:text-white/30 focus:border-white/60"
        >
        <textarea
          v-model="description"
          rows="3"
          maxlength="500"
          :placeholder="$t('albums.descriptionPlaceholder')"
          class="w-full resize-none rounded-sm border border-white/15 bg-black/40 px-3 py-2 text-sm outline-none placeholder:text-white/30 focus:border-white/60"
        />
        <p v-if="error" class="text-sm text-red-300">{{ error }}</p>
      </form>
      <template #footer>
        <button type="button" class="rounded-sm px-4 py-2 text-sm font-semibold text-white/70 hover:text-white" @click="creating = false">{{ $t('common.cancel') }}</button>
        <button type="button" class="rounded-sm bg-white px-4 py-2 text-sm font-bold text-black hover:bg-white/80 disabled:opacity-50" :disabled="busy || !name.trim()" @click="create">
          {{ busy ? $t('albums.creating') : $t('albums.create') }}
        </button>
      </template>
    </UiModal>
  </div>
</template>
