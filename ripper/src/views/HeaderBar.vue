<script setup lang="ts">
import { api } from '../api'
import { t } from '../i18n'
import { go, store } from '../store'

async function logout() {
  await api.logout().catch(() => {})
}
</script>

<template>
  <header class="flex items-center justify-between border-b border-neutral-800 px-4 py-2.5">
    <div class="flex items-center gap-2">
      <span class="text-lg font-black tracking-tight text-red-600">VHS Family</span>
      <span class="text-lg font-light tracking-tight">Ripper</span>
    </div>
    <div class="flex items-center gap-3 text-sm">
      <button
        v-if="store.me && store.view !== 'queue'"
        class="relative rounded-md px-2 py-1 text-neutral-400 hover:text-white"
        @click="go('queue')"
      >
        {{ t('queue') }}
        <span
          v-if="store.activeJobs"
          class="absolute -right-1 -top-1 rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white"
        >
          {{ store.activeJobs }}
        </span>
      </button>
      <div v-if="store.me" class="flex items-center gap-2">
        <span class="text-neutral-400">{{ store.me.name }} · {{ store.me.familyName }}</span>
        <button class="rounded-md px-2 py-1 text-neutral-500 hover:text-white" :title="t('signOut')" @click="logout">
          {{ t('signOut') }}
        </button>
      </div>
    </div>
  </header>
</template>
