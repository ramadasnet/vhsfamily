<script setup lang="ts">
const { loggedIn } = useUserSession()
const route = useRoute()
const publicNavigation = computed(() => route.meta.auth === false && route.path !== '/login' && !route.path.startsWith('/invite/'))
</script>

<template>
  <div class="mx-auto min-h-screen max-w-[1440px] bg-surface text-ink">
    <AppHeader v-if="loggedIn" />
    <PublicHeader v-else-if="publicNavigation" />
    <main>
      <slot />
    </main>
    <AppFooter v-if="loggedIn || publicNavigation" />
  </div>
</template>
