<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { api } from '../api'
import { go, store } from '../store'

const video = ref('')
const audio = ref('')
const loading = ref(true)
const error = ref('')

const videoDevices = computed(() => store.devices.filter(d => d.kind !== 'audio'))
const audioDevices = computed(() => store.devices.filter(d => d.kind === 'audio'))

async function refresh() {
  loading.value = true
  error.value = ''
  try {
    store.devices = await api.listDevices()
    if (!video.value) {
      video.value = videoDevices.value.find(d => d.kind === 'video')?.name ?? videoDevices.value[0]?.name ?? ''
    }
  } catch (e) {
    error.value = String(e)
  } finally {
    loading.value = false
  }
}

async function setStandard(s: 'ntsc' | 'pal') {
  store.standard = s
  await api.setStandard(s).catch(() => {})
}

function start() {
  if (!video.value) return
  const dev = videoDevices.value.find(d => d.name === video.value)
  go('record')
  api
    .startCapture(video.value, audio.value || null, store.standard, dev?.kind === 'simulated')
    .then(c => (store.capture = { device: c.device, output: c.output, elapsedSec: 0 }))
    .catch(e => {
      store.notice = `Could not start capture: ${e}`
      go('device')
    })
}

async function downloadFfmpeg() {
  store.ffmpeg = 'downloading'
  try {
    await api.ensureFfmpeg()
    await refresh()
  } catch (e) {
    error.value = String(e)
  }
}

onMounted(refresh)
</script>

<template>
  <div class="mx-auto max-w-md px-4 pt-10">
    <h1 class="text-xl font-semibold">Pick your capture device</h1>
    <p class="mt-1 text-sm text-neutral-400">The USB dongle between the VCR and this PC.</p>

    <div v-if="store.ffmpeg === 'missing'" class="mt-6 rounded-lg border border-neutral-800 p-4">
      <p class="text-sm">ffmpeg is needed once to drive the capture hardware.</p>
      <button class="mt-3 w-full rounded-lg bg-neutral-700 px-4 py-2 text-sm font-semibold hover:bg-neutral-600" @click="downloadFfmpeg">
        Download ffmpeg
      </button>
    </div>
    <div v-else-if="store.ffmpeg === 'downloading'" class="mt-6 rounded-lg border border-neutral-800 p-4">
      <p class="text-sm">Downloading ffmpeg…</p>
      <div class="mt-2 h-1.5 overflow-hidden rounded bg-neutral-800">
        <div
          class="h-full bg-red-600 transition-all"
          :style="{ width: store.ffmpegProgress?.total ? `${(store.ffmpegProgress.done / store.ffmpegProgress.total) * 100}%` : '40%' }"
        />
      </div>
    </div>

    <template v-else>
      <div v-if="loading" class="mt-8 text-sm text-neutral-500">Scanning devices…</div>
      <template v-else>
        <label class="mt-6 block text-xs font-semibold uppercase tracking-wide text-neutral-500">Video source</label>
        <select v-model="video" class="mt-1 w-full rounded-md bg-neutral-900 px-3 py-2 text-sm">
          <option v-for="d in videoDevices" :key="d.name" :value="d.name">{{ d.name }}</option>
        </select>
        <p v-if="!videoDevices.length" class="mt-2 text-sm text-amber-400">
          No capture device found. Plug the USB device in, then rescan.
        </p>

        <label class="mt-4 block text-xs font-semibold uppercase tracking-wide text-neutral-500">Audio source</label>
        <select v-model="audio" class="mt-1 w-full rounded-md bg-neutral-900 px-3 py-2 text-sm">
          <option value="">(same as video / none)</option>
          <option v-for="d in audioDevices" :key="d.name" :value="d.name">{{ d.name }}</option>
        </select>

        <label class="mt-4 block text-xs font-semibold uppercase tracking-wide text-neutral-500">Tape format</label>
        <div class="mt-1 flex gap-2">
          <button
            v-for="s in (['ntsc', 'pal'] as const)"
            :key="s"
            class="flex-1 rounded-md border px-3 py-2 text-sm font-semibold uppercase transition"
            :class="store.standard === s ? 'border-red-600 bg-red-600/10 text-white' : 'border-neutral-700 text-neutral-400'"
            @click="setStandard(s)"
          >
            {{ s }}
          </button>
        </div>
        <p class="mt-1 text-xs text-neutral-600">NTSC for the Americas/Japan, PAL for Europe.</p>

        <div class="mt-8 flex gap-2">
          <button
            class="flex-1 rounded-lg bg-red-600 px-4 py-3 font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
            :disabled="!video"
            @click="start"
          >
            Start ripping
          </button>
          <button class="rounded-lg border border-neutral-700 px-4 py-3 text-sm text-neutral-300 hover:bg-neutral-800" @click="refresh">
            Rescan
          </button>
        </div>
      </template>
      <p v-if="error" class="mt-3 text-sm text-red-400">{{ error }}</p>
    </template>
  </div>
</template>
