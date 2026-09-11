<script setup lang="ts">
const config = useRuntimeConfig()
useHead({
  titleTemplate: title => (title ? `${title} · ${config.public.appName}` : config.public.appName),
})
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
