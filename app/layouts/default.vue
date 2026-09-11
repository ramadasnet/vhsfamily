<script setup lang="ts">
const { loggedIn } = useUserSession()
</script>

<template>
  <div class="min-h-screen bg-surface text-white">
    <AppHeader v-if="loggedIn" />
    <main :class="loggedIn ? 'pt-16' : ''">
      <slot />
    </main>
    <AppFooter v-if="loggedIn" />
  </div>
</template>
