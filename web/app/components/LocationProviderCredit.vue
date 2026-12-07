<script setup lang="ts">
import type { GeocodingProvider } from '~~/shared/types'

defineProps<{ provider: GeocodingProvider }>()
</script>

<template>
  <span class="text-xs leading-snug text-muted">
    <a v-if="provider === 'geoapify'" href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer" class="underline underline-offset-2">Powered by Geoapify</a>
    <a v-else href="https://locationiq.com/" target="_blank" rel="noopener noreferrer" class="underline underline-offset-2">LocationIQ</a>
    · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" class="underline underline-offset-2">© OpenStreetMap</a>
  </span>
</template>
