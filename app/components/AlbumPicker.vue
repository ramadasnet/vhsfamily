<script setup lang="ts">
import type { AlbumDTO } from '~~/shared/types'

/**
 * "Create a new album or pick an existing one" control used by upload & import.
 * v-model shape: { albumId?: string; newAlbum?: { name, description } }
 */
const model = defineModel<{ albumId?: string, newAlbum?: { name: string, description?: string } }>({ required: true })

const { data: albums, pending } = await useFetch<AlbumDTO[]>('/api/albums', { default: () => [] })
const { albumsLeft, isPremium } = useMe()

const mode = ref<'existing' | 'new'>(albums.value.length ? 'existing' : 'new')
const selectedId = ref<string>(albums.value[0]?.id ?? '')
const newName = ref('')
const newDescription = ref('')

const canCreate = computed(() => isPremium.value || albumsLeft.value === null || albumsLeft.value > 0)

watchEffect(() => {
  if (mode.value === 'existing' && selectedId.value) {
    model.value = { albumId: selectedId.value }
  } else if (mode.value === 'new') {
    model.value = { newAlbum: { name: newName.value.trim(), description: newDescription.value.trim() || undefined } }
  } else {
    model.value = {}
  }
})

watch(albums, (list) => {
  if (!selectedId.value && list.length) selectedId.value = list[0]!.id
  if (!list.length) mode.value = 'new'
})
</script>

<template>
  <div class="space-y-3">
    <div class="grid grid-cols-2 gap-2 rounded-sm bg-black/40 p-1 text-sm font-semibold">
      <button
        type="button"
        class="rounded-sm py-2 transition"
        :class="mode === 'existing' ? 'bg-white text-black' : 'text-white/70 hover:text-white'"
        :disabled="!albums.length"
        @click="mode = 'existing'"
      >
        {{ $t('picker.existing') }}
      </button>
      <button
        type="button"
        class="rounded-sm py-2 transition"
        :class="mode === 'new' ? 'bg-white text-black' : 'text-white/70 hover:text-white'"
        @click="mode = 'new'"
      >
        {{ $t('picker.new') }}
      </button>
    </div>

    <div v-if="mode === 'existing'">
      <p v-if="pending" class="text-sm text-muted">{{ $t('picker.loading') }}</p>
      <div v-else class="grid max-h-56 gap-1 overflow-y-auto pr-1">
        <label
          v-for="a in albums"
          :key="a.id"
          class="flex cursor-pointer items-center gap-3 rounded-sm border px-3 py-2 transition"
          :class="selectedId === a.id ? 'border-white bg-white/10' : 'border-white/10 hover:border-white/40'"
        >
          <input v-model="selectedId" type="radio" :value="a.id" class="accent-brand">
          <div class="h-9 w-16 shrink-0 overflow-hidden rounded-sm bg-surface-3">
            <img v-if="a.coverUrl" :src="a.coverUrl" :alt="a.name" class="h-full w-full object-cover">
          </div>
          <div class="min-w-0">
            <p class="truncate text-sm font-semibold">{{ a.name }}</p>
            <p class="text-xs text-muted">{{ $t('browse.videosCount', { count: a.videoCount }) }}</p>
          </div>
        </label>
      </div>
    </div>

    <div v-else class="space-y-2">
      <div v-if="!canCreate" class="rounded-sm border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-200">
        {{ $t('picker.limit', { max: PLAN_LIMITS.free.maxAlbums }) }}
        <NuxtLink to="/family#plan" class="font-semibold underline">{{ $t('common.goPremium') }}</NuxtLink> {{ $t('albums.premiumForUnlimited') }}
      </div>
      <input
        v-model="newName"
        type="text"
        :placeholder="$t('picker.namePlaceholder')"
        maxlength="80"
        class="w-full rounded-sm border border-white/15 bg-black/40 px-3 py-2 text-sm outline-none transition placeholder:text-white/30 focus:border-white/60"
        :disabled="!canCreate"
      >
      <textarea
        v-model="newDescription"
        rows="2"
        :placeholder="$t('picker.descriptionPlaceholder')"
        maxlength="500"
        class="w-full resize-none rounded-sm border border-white/15 bg-black/40 px-3 py-2 text-sm outline-none transition placeholder:text-white/30 focus:border-white/60"
        :disabled="!canCreate"
      />
    </div>
  </div>
</template>
