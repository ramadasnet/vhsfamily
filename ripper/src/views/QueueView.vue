<script setup lang="ts">
import { computed } from 'vue'
import { api, type JobView } from '../api'
import { t } from '../i18n'
import { go, store } from '../store'

const hasFinished = computed(() => store.jobs.some(j => j.status === 'done' || j.status === 'cancelled'))
const allDone = computed(() => store.jobs.length > 0 && store.activeJobs === 0)

function fmtSize(bytes: number): string {
  if (!bytes) return ''
  const gb = bytes / 1024 ** 3
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`
}

function statusLabel(j: JobView): string {
  switch (j.status) {
    case 'queued':
      return t('waiting')
    case 'encoding':
      return t('preparing')
    case 'uploading':
      return t('uploading', { pct: Math.round(j.progress * 100) })
    case 'done':
      return t('done')
    case 'failed':
      return t('failed')
    case 'cancelled':
      return t('cancelled')
  }
}

async function retry(j: JobView) {
  await api.retryJob(j.id).catch(e => (store.notice = String(e)))
}
async function cancel(j: JobView) {
  await api.cancelJob(j.id).catch(e => (store.notice = String(e)))
}
async function hide() {
  await api.hideWindow().catch(() => {})
}
</script>

<template>
  <div class="mx-auto max-w-2xl px-4 py-6">
    <div class="flex items-center justify-between">
      <div>
        <h1 class="text-xl font-semibold">{{ t('uploadQueue') }}</h1>
        <p v-if="store.activeJobs" class="mt-1 text-sm text-neutral-400">
          {{ t(store.activeJobs === 1 ? 'toGoOne' : 'toGoMany', { count: store.activeJobs }) }}
        </p>
        <p v-else-if="allDone" class="mt-1 text-sm text-green-400">{{ t('allDone') }}</p>
        <p v-else class="mt-1 text-sm text-neutral-500">{{ t('nothingQueued') }}</p>
      </div>
      <div class="flex gap-2">
        <button
          v-if="hasFinished"
          class="rounded-lg border border-neutral-700 px-3 py-2 text-xs text-neutral-300 hover:bg-neutral-800"
          @click="api.clearFinished()"
        >
          {{ t('clearFinished') }}
        </button>
        <button
          v-if="store.activeJobs"
          class="rounded-lg border border-neutral-700 px-3 py-2 text-xs text-neutral-300 hover:bg-neutral-800"
          @click="hide"
        >
          {{ t('minimizeToTray') }}
        </button>
        <button
          v-if="store.capture"
          class="rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-500"
          @click="go('record')"
        >
          {{ t('backToRecording') }}
        </button>
        <button
          v-else
          class="rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-500"
          @click="go('device')"
        >
          {{ t('ripAnother') }}
        </button>
      </div>
    </div>

    <ul class="mt-4 space-y-2">
      <li v-for="j in store.jobs" :key="j.id" class="rounded-lg border border-neutral-800 p-3">
        <div class="flex items-center justify-between gap-3 text-sm">
          <div class="min-w-0">
            <p class="truncate font-medium">{{ j.title }}</p>
            <p class="truncate text-xs text-neutral-500">{{ j.albumName }} {{ fmtSize(j.sizeBytes) }}</p>
          </div>
          <span
            class="shrink-0 text-xs"
            :class="j.status === 'done' ? 'text-green-400' : j.status === 'failed' ? 'text-red-400' : 'text-neutral-400'"
          >
            {{ statusLabel(j) }}
          </span>
        </div>
        <div class="mt-2 h-1.5 overflow-hidden rounded bg-neutral-800">
          <div
            class="h-full transition-all"
            :class="j.status === 'failed' ? 'bg-red-800' : 'bg-red-600'"
            :style="{ width: `${Math.round(j.progress * 100)}%` }"
          />
        </div>
        <p v-if="j.error" class="mt-1.5 truncate text-xs text-red-400" :title="j.error">{{ j.error }}</p>
        <div v-if="j.status === 'failed' || j.status === 'uploading' || j.status === 'queued' || j.status === 'encoding'" class="mt-2 flex gap-2">
          <button v-if="j.status === 'failed'" class="rounded bg-neutral-800 px-2.5 py-1 text-xs hover:bg-neutral-700" @click="retry(j)">
            {{ t('retry') }}
          </button>
          <button class="rounded bg-neutral-800 px-2.5 py-1 text-xs text-neutral-400 hover:bg-neutral-700 hover:text-red-400" @click="cancel(j)">
            {{ t('cancel') }}
          </button>
        </div>
      </li>
    </ul>
  </div>
</template>
