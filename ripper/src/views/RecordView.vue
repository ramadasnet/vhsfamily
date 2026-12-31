<script setup lang="ts">
import { computed, ref } from 'vue'
import { api } from '../api'
import { t } from '../i18n'
import { go, store } from '../store'

const stopping = ref(false)

const elapsed = computed(() => {
  const s = Math.floor(store.capture?.elapsedSec ?? 0)
  const h = String(Math.floor(s / 3600)).padStart(2, '0')
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
  const sec = String(s % 60).padStart(2, '0')
  return `${h}:${m}:${sec}`
})

async function stop() {
  stopping.value = true
  try {
    const path = await api.stopCapture()
    store.capture = null
    if (store.session?.master !== path) {
      // capture-ended may have raced ahead, or an older recording may still be open; cover both.
      store.session = { master: path, simulated: false, durationSec: 0, width: 0, height: 0 }
    }
    // If stop_capture won the slot race the monitor never emits capture-ended,
    // so navigate to editing ourselves.
    go('edit')
  } catch (e) {
    store.notice = String(e)
  } finally {
    stopping.value = false
  }
}
</script>

<template>
  <div class="mx-auto flex max-w-md flex-col items-center px-4 pt-20 text-center">
    <div class="flex items-center gap-2 text-sm text-neutral-400">
      <span class="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" />
      {{ t('recording', { device: store.capture?.device ?? '' }) }}
    </div>
    <p class="mt-6 font-mono text-6xl font-light tabular-nums">{{ elapsed }}</p>
    <p class="mt-2 text-xs text-neutral-500">{{ t('recordHint') }}</p>
    <button
      class="mt-10 rounded-lg bg-red-600 px-10 py-3 font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
      :disabled="stopping"
      @click="stop"
    >
      {{ stopping ? t('finishing') : t('stop') }}
    </button>
  </div>
</template>
