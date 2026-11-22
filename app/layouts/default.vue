<script setup lang="ts">
const { loggedIn } = useUserSession()
</script>

<template>
  <div class="mx-auto min-h-screen max-w-[1440px] bg-surface text-ink">
    <AppHeader v-if="loggedIn" />
    <main>
      <slot />
    </main>
    <AppFooter v-if="loggedIn" />
  </div>
</template>
