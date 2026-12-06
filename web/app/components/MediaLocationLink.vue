<script setup lang="ts">
import type { MediaLocation } from '~~/shared/types'

const props = defineProps<{ location: MediaLocation }>()
const label = computed(() => `${props.location.latitude.toFixed(4)}, ${props.location.longitude.toFixed(4)}`)
const url = computed(() => {
  const { latitude, longitude } = props.location
  return `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=15/${latitude}/${longitude}`
})
</script>

<template>
  <a :href="url" target="_blank" rel="noopener noreferrer" :aria-label="$t('location.openMap', { coordinates: label })" class="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-sage underline decoration-sage/40 underline-offset-3 hover:text-brand">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" class="size-4 shrink-0" aria-hidden="true">
      <path d="M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2.25" />
    </svg>
    {{ label }}
  </a>
</template>
