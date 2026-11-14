<script setup lang="ts">
import { computed, ref } from 'vue'
import { api } from '../api'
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
    <h1 class="text-xl font-semibold">Name the album</h1>
    <p class="mt-1 text-sm text-neutral-400">
      {{ segments.length }} video{{ segments.length === 1 ? '' : 's' }} will land in a new album on VHS Family.
    </p>

    <ul class="mt-4 space-y-1 rounded-lg border border-neutral-800 p-3 text-sm">
      <li v-for="(s, i) in segments" :key="i" class="flex justify-between gap-2">
        <span class="truncate">{{ s.title || `Video ${i + 1}` }}</span>
        <span class="shrink-0 text-neutral-500">{{ Math.round(s.end - s.start) }}s</span>
      </li>
    </ul>

    <input
      v-model="album"
      class="mt-4 w-full rounded-md bg-neutral-900 px-3 py-3"
      placeholder="e.g. Summer 1994 — Lake house"
      @keydown.enter="upload"
    />

    <button
      class="mt-4 w-full rounded-lg bg-red-600 px-4 py-3 font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
      :disabled="!canSubmit || submitting"
      @click="upload"
    >
      {{ submitting ? 'Starting…' : 'Upload to VHS Family' }}
    </button>
    <p class="mt-3 text-xs text-neutral-500">
      Uploads continue in the tray if you close the window. Files are deleted from this PC once they are safely uploaded.
    </p>
    <p v-if="error" class="mt-3 text-sm text-red-400">{{ error }}</p>
  </div>
</template>
