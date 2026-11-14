<script setup lang="ts">
import type { NuxtError } from '#app'

const props = defineProps<{ error: NuxtError }>()
const { t } = useI18n()
const title = computed(() => (props.error.statusCode === 404 ? t('errorPage.notFoundTitle') : t('errorPage.genericTitle')))
const message = computed(() =>
  props.error.statusCode === 404
    ? t('errorPage.notFoundText')
    : props.error.statusMessage || props.error.message || t('errorPage.genericText'),
)
</script>

<template>
  <div class="flex min-h-screen flex-col items-center justify-center bg-surface px-6 text-center text-white">
    <AppLogo size="md" />
    <p class="mt-10 text-7xl font-black text-white/10">{{ error.statusCode }}</p>
    <h1 class="-mt-6 text-3xl font-black">{{ title }}</h1>
    <p class="mt-2 max-w-md text-white/60">{{ message }}</p>
    <button type="button" class="mt-8 rounded-sm bg-white px-6 py-2.5 font-bold text-black transition hover:bg-white/80" @click="clearError({ redirect: '/' })">
      {{ $t('errorPage.backHome') }}
    </button>
  </div>
</template>
