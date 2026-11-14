<script setup lang="ts">
import { onMounted } from 'vue'
import { initStore, store } from './store'
import HeaderBar from './views/HeaderBar.vue'
import LoginView from './views/LoginView.vue'
import DeviceView from './views/DeviceView.vue'
import RecordView from './views/RecordView.vue'
import EditView from './views/EditView.vue'
import PublishView from './views/PublishView.vue'
import QueueView from './views/QueueView.vue'

onMounted(() => {
  initStore().catch(err => {
    store.notice = String(err)
    store.view = 'login'
  })
})
</script>

<template>
  <div class="flex h-screen flex-col overflow-hidden">
    <HeaderBar />
    <main class="flex-1 overflow-y-auto">
      <p v-if="store.notice" class="mx-4 mt-3 rounded-lg bg-red-950/60 px-4 py-2 text-sm text-red-300">
        {{ store.notice }}
      </p>
      <LoginView v-if="store.view === 'login'" />
      <DeviceView v-else-if="store.view === 'device'" />
      <RecordView v-else-if="store.view === 'record'" />
      <EditView v-else-if="store.view === 'edit'" />
      <PublishView v-else-if="store.view === 'publish'" />
      <QueueView v-else-if="store.view === 'queue'" />
    </main>
  </div>
</template>
