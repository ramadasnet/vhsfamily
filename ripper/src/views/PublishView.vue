<script setup lang="ts">
import { computed, ref } from 'vue'
import { api } from '../api'
import { t } from '../i18n'
import { go, store } from '../store'

const album = ref('')
const error = ref('')
const submitting = ref(false)

const segments = computed(() => store.pendingSegments)

const canSubmit = computed(() => album.value.trim().length > 0 && segments.value.length > 0)

async function upload() {
  if (!canSubmit.value || !store.session || submitting.value) return
  submitting.value = true
  error.value = ''
  try {
    await api.queueSegments(album.value.trim(), store.session.master, segments.value, !store.session.simulated)
    store.session = null
    store.pendingSegments = []
    go('queue')
  } catch (e) {
    error.value = String(e)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="mx-auto max-w-md px-4 pt-10">
    <h1 class="text-xl font-semibold">{{ t('nameAlbum') }}</h1>
    <p class="mt-1 text-sm text-neutral-400">
      {{ t(segments.length === 1 ? 'landedOne' : 'landedMany', { count: segments.length }) }}
    </p>

    <ul class="mt-4 space-y-1 rounded-lg border border-neutral-800 p-3 text-sm">
      <li v-for="(s, i) in segments" :key="i" class="flex justify-between gap-2">
        <span class="truncate">{{ s.title || t('defaultTitle', { n: i + 1 }) }}</span>
        <span class="shrink-0 text-neutral-500">{{ Math.round(s.end - s.start) }}s</span>
      </li>
    </ul>

    <input
      v-model="album"
      class="mt-4 w-full rounded-md bg-neutral-900 px-3 py-3"
      :placeholder="t('albumPlaceholder')"
      @keydown.enter="upload"
    />

    <button
      class="mt-4 w-full rounded-lg bg-red-600 px-4 py-3 font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
      :disabled="!canSubmit || submitting"
      @click="upload"
    >
      {{ submitting ? t('starting') : t('upload') }}
    </button>
    <p class="mt-3 text-xs text-neutral-500">
      {{ t('uploadHint') }}
    </p>
    <p v-if="error" class="mt-3 text-sm text-red-400">{{ error }}</p>
  </div>
</template>
