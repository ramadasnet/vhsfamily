<script setup lang="ts">
import { ref, watch } from 'vue'
import { api } from '../api'
import { store } from '../store'

const code = ref('')
// store.siteUrl arrives asynchronously with app_state; seed the field once it lands.
const siteUrl = ref(store.siteUrl)
watch(
  () => store.siteUrl,
  v => {
    if (!siteUrl.value) siteUrl.value = v
  },
)
const editingUrl = ref(false)
const error = ref('')

async function signIn() {
  error.value = ''
  store.busy = true
  try {
    if (editingUrl.value || siteUrl.value !== store.siteUrl) {
      await api.setSiteUrl(siteUrl.value)
      store.siteUrl = siteUrl.value
    }
    await api.startLogin()
  } catch (e) {
    error.value = String(e)
  } finally {
    store.busy = false
  }
}

async function submitCode() {
  if (!code.value.trim()) return
  error.value = ''
  store.busy = true
  try {
    await api.submitLoginCode(code.value)
  } catch (e) {
    error.value = String(e)
  } finally {
    store.busy = false
  }
}
</script>

<template>
  <div class="mx-auto flex max-w-sm flex-col items-center px-4 pt-16 text-center">
    <div class="mb-8">
      <p class="text-4xl font-black tracking-tight"><span class="text-red-600">VHS</span> Ripper</p>
      <p class="mt-2 text-sm text-neutral-400">Tape in. Family album out.</p>
    </div>

    <button
      class="w-full rounded-lg bg-red-600 px-4 py-3 font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
      :disabled="store.busy"
      @click="signIn"
    >
      Sign in with VHS Family
    </button>
    <p class="mt-3 text-xs text-neutral-500">Your browser opens to sign in, then hands you back here.</p>

    <div class="mt-8 w-full rounded-lg border border-neutral-800 p-3">
      <p class="mb-2 text-xs text-neutral-500">Browser didn't hand you back? Paste the code:</p>
      <div class="flex gap-2">
        <input
          v-model="code"
          class="min-w-0 flex-1 rounded-md bg-neutral-900 px-3 py-2 text-xs"
          placeholder="Paste login code"
          @keydown.enter="submitCode"
        />
        <button
          class="rounded-md bg-neutral-700 px-3 py-2 text-xs font-semibold hover:bg-neutral-600 disabled:opacity-50"
          :disabled="store.busy || !code.trim()"
          @click="submitCode"
        >
          Use code
        </button>
      </div>
    </div>

    <button class="mt-4 text-xs text-neutral-600 underline hover:text-neutral-400" @click="editingUrl = !editingUrl">
      Server: {{ siteUrl }}
    </button>
    <input
      v-if="editingUrl"
      v-model="siteUrl"
      class="mt-2 w-full rounded-md bg-neutral-900 px-3 py-2 text-xs"
      placeholder="https://your-vhsfamily-server"
    />
    <p v-if="error" class="mt-3 text-sm text-red-400">{{ error }}</p>
  </div>
</template>
