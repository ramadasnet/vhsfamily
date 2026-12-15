<script setup lang="ts">
const route = useRoute()
const { user, clear } = useUserSession()
const { family, isPremium } = useMe()

const menuOpen = ref(false)
const mobileOpen = ref(false)

watch(() => route.fullPath, () => {
  menuOpen.value = false
  mobileOpen.value = false
})

const { t } = useI18n()
const links = computed(() => [
  { to: '/browse', label: t('nav.home') },
  { to: '/albums', label: t('nav.albums') },
  { to: '/timeline', label: t('nav.timeline') },
  { to: '/upload', label: t('nav.upload') },
  { to: '/import/google-photos', label: t('nav.import') },
])

async function logout() {
  await clear()
  await navigateTo('/')
}

const initials = computed(() => (user.value?.name || '?').split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase())
</script>

<template>
  <header
    class="sticky top-0 z-40 border-b border-ink/15 bg-surface/95 backdrop-blur-sm"
    @keydown.esc="menuOpen = false; mobileOpen = false"
  >
    <div class="flex h-20 items-center gap-2 px-4 md:gap-8 md:px-12">
      <NuxtLink to="/" class="shrink-0">
        <AppLogo />
      </NuxtLink>

      <nav class="hidden items-center gap-5 text-sm lg:flex">
        <NuxtLink
          v-for="l in links"
          :key="l.to"
          :to="l.to"
          class="border-b-2 border-transparent py-2 text-muted transition hover:text-brand"
          active-class="!border-brand !text-brand font-semibold"
        >
          {{ l.label }}
        </NuxtLink>
      </nav>

      <div class="ml-auto flex items-center gap-1 sm:gap-3">
        <NuxtLink
          v-if="!isPremium"
          to="/billing"
          class="hidden rounded-sm border border-ink/30 px-2.5 py-1 text-xs font-semibold text-ink transition hover:border-ink hover:text-ink sm:inline-block"
        >
          {{ $t('common.goPremium') }}
        </NuxtLink>
        <span v-else class="hidden rounded-sm bg-amber-400/90 px-2 py-0.5 text-[11px] font-black uppercase tracking-wide text-black sm:inline-block">
          {{ $t('nav.premium') }}
        </span>

        <LanguageSelect />

        <div class="relative">
          <button
            type="button"
            class="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full"
            :aria-label="$t('nav.manageFamily')"
            :aria-expanded="menuOpen"
            aria-haspopup="menu"
            @click="menuOpen = !menuOpen"
          >
            <img
              v-if="user?.avatarUrl"
              :src="user.avatarUrl"
              :alt="user.name"
              class="h-9 w-9 rounded-full object-cover"
              referrerpolicy="no-referrer"
            >
            <span
              v-else
              class="flex h-9 w-9 items-center justify-center rounded-full bg-sage text-xs font-bold text-white"
            >{{ initials }}</span>
            <svg class="hidden h-3 w-3 text-ink transition md:block" :class="menuOpen ? 'rotate-180' : ''" viewBox="0 0 12 12" fill="currentColor"><path d="M6 8L1 3h10z" /></svg>
          </button>

          <Transition name="fade">
            <div
              v-if="menuOpen"
              class="absolute right-0 mt-3 w-60 rounded-sm border border-ink/15 bg-surface-2 py-2 text-sm shadow-2xl"
              role="menu"
            >
              <div class="border-b border-ink/15 px-4 py-2">
                <p class="truncate font-semibold">{{ user?.name }}</p>
                <p class="truncate text-xs text-muted">{{ family?.name }}</p>
              </div>
              <NuxtLink to="/family" class="block px-4 py-2 text-ink hover:bg-ink/5 hover:text-ink" role="menuitem">{{ $t('nav.manageFamily') }}</NuxtLink>
              <NuxtLink to="/settings" class="block px-4 py-2 text-ink hover:bg-ink/5 hover:text-ink" role="menuitem">{{ $t('settings.title') }}</NuxtLink>
              <NuxtLink to="/billing" class="block px-4 py-2 text-ink hover:bg-ink/5 hover:text-ink" role="menuitem">{{ $t('nav.planBilling') }}</NuxtLink>
              <NuxtLink to="/help" class="block px-4 py-2 text-ink hover:bg-ink/5 hover:text-ink" role="menuitem">{{ $t('nav.help') }}</NuxtLink>
              <button type="button" class="block w-full px-4 py-2 text-left text-ink hover:bg-ink/5 hover:text-ink" role="menuitem" @click="logout">
                {{ $t('nav.signOut') }}
              </button>
            </div>
          </Transition>
        </div>

        <button type="button" class="flex h-11 w-11 items-center justify-center lg:hidden" :aria-label="$t('nav.menu')" :aria-expanded="mobileOpen" aria-controls="mobile-navigation" @click="mobileOpen = !mobileOpen">
          <svg class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
      </div>
    </div>

    <nav v-if="mobileOpen" id="mobile-navigation" class="flex flex-col border-t border-ink/15 px-4 py-2 lg:hidden">
      <NuxtLink
        v-for="l in links"
        :key="l.to"
        :to="l.to"
        class="py-3 text-ink"
        active-class="!text-ink font-semibold"
      >
        {{ l.label }}
      </NuxtLink>
    </nav>
  </header>
</template>

<style>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
