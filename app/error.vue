<script setup lang="ts">
import type { NuxtError } from '#app'

const props = defineProps<{ error: NuxtError }>()
const title = computed(() => (props.error.statusCode === 404 ? 'Lost the tape?' : 'Something went wrong'))
const message = computed(() =>
  props.error.statusCode === 404
    ? "We couldn't find what you were looking for."
    : props.error.statusMessage || props.error.message || 'Please try again.',
)
</script>

<template>
  <div class="flex min-h-screen flex-col items-center justify-center bg-surface px-6 text-center text-white">
    <AppLogo size="md" />
    <p class="mt-10 text-7xl font-black text-white/10">{{ error.statusCode }}</p>
    <h1 class="-mt-6 text-3xl font-black">{{ title }}</h1>
    <p class="mt-2 max-w-md text-white/60">{{ message }}</p>
    <button type="button" class="mt-8 rounded-sm bg-white px-6 py-2.5 font-bold text-black transition hover:bg-white/80" @click="clearError({ redirect: '/' })">
      Back home
    </button>
  </div>
</template>
