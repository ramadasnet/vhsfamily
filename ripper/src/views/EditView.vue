<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { convertFileSrc } from '@tauri-apps/api/core'
import { api } from '../api'
import { t } from '../i18n'
import { go, store } from '../store'

interface Segment {
  title: string
  start: number
  end: number
}

const videoEl = ref<HTMLVideoElement>()
const segments = ref<Segment[]>([{ title: '', start: 0, end: 0 }])
const duration = ref(0)
const error = ref('')

const src = computed(() => (store.session ? convertFileSrc(store.session.master) : ''))

function fmt(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = s % 60
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
    : `${m}:${String(ss).padStart(2, '0')}`
}

function now(): number {
  return videoEl.value?.currentTime ?? 0
}

function addSegment() {
  const last = segments.value[segments.value.length - 1]
  segments.value.push({ title: '', start: last ? last.end : now(), end: duration.value })
}

function removeSegment(i: number) {
  segments.value.splice(i, 1)
}

const canContinue = computed(
  () => segments.value.length > 0 && segments.value.every(s => s.end > s.start && s.end <= duration.value + 0.5),
)

async function continueToPublish() {
  if (!canContinue.value || !store.session) return
  store.pendingSegments = segments.value.map(s => ({ ...s }))
  go('publish')
}

onMounted(async () => {
  if (!store.session) return
  try {
    const probe = await api.probe(store.session.master)
    store.session.durationSec = probe.durationSec
    store.session.width = probe.width
    store.session.height = probe.height
    duration.value = probe.durationSec
    segments.value[0] = { title: '', start: 0, end: probe.durationSec }
  } catch (e) {
    error.value = String(e)
  }
})
</script>

<template>
  <div class="mx-auto max-w-3xl px-4 py-6">
    <h1 class="text-xl font-semibold">{{ t('editTitle') }}</h1>
    <p class="mt-1 text-sm text-neutral-400">{{ t('editSubtitle') }}</p>

    <video ref="videoEl" :src="src" controls class="mt-4 aspect-video w-full rounded-lg bg-black" />

    <div class="mt-4 space-y-2">
      <div
        v-for="(seg, i) in segments"
        :key="i"
        class="flex flex-wrap items-center gap-2 rounded-lg border border-neutral-800 p-3"
      >
        <input
          v-model="seg.title"
          class="min-w-0 flex-1 rounded-md bg-neutral-900 px-3 py-2 text-sm"
          :placeholder="t('videoTitle', { n: i + 1 })"
        />
        <div class="flex items-center gap-1 text-xs">
          <button class="rounded bg-neutral-800 px-2 py-1.5 hover:bg-neutral-700" :title="t('setStart')" @click="seg.start = now()">
            ⏵ {{ fmt(seg.start) }}
          </button>
          <span class="text-neutral-600">→</span>
          <button class="rounded bg-neutral-800 px-2 py-1.5 hover:bg-neutral-700" :title="t('setEnd')" @click="seg.end = now()">
            {{ fmt(seg.end) }} ⏹
          </button>
          <button
            class="ml-1 rounded px-2 py-1.5 text-neutral-500 hover:bg-neutral-800 hover:text-red-400"
            :title="t('removeSeg')"
            :disabled="segments.length === 1"
            @click="removeSegment(i)"
          >
            ✕
          </button>
        </div>
      </div>
    </div>

    <div class="mt-6 flex items-center justify-between">
      <button class="rounded-lg border border-neutral-700 px-4 py-2.5 text-sm text-neutral-300 hover:bg-neutral-800" @click="addSegment">
        {{ t('addVideo') }}
      </button>
      <button
        class="rounded-lg bg-red-600 px-6 py-2.5 font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
        :disabled="!canContinue"
        @click="continueToPublish"
      >
        {{ t('continue') }}
      </button>
    </div>
    <p v-if="error" class="mt-3 text-sm text-red-400">{{ error }}</p>
  </div>
</template>
