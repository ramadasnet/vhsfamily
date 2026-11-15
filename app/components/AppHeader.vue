<script setup lang="ts">
const route = useRoute()
const { user, clear } = useUserSession()
const { family, isPremium } = useMe()

const scrolled = ref(false)
const menuOpen = ref(false)
const mobileOpen = ref(false)

function onScroll() {
  scrolled.value = window.scrollY > 24
}
onMounted(() => {
  onScroll()
  window.addEventListener('scroll', onScroll, { passive: true })
})
onBeforeUnmount(() => window.removeEventListener('scroll', onScroll))

watch(() => route.fullPath, () => {
  menuOpen.value = false
  mobileOpen.value = false
})

const { t } = useI18n()
const links = computed(() => [
  { to: '/browse', label: t('nav.home') },
  { to: '/albums', label: t('nav.albums') },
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
    class="fixed inset-x-0 top-0 z-40 transition-colors duration-300"
    :class="scrolled || mobileOpen ? 'bg-surface shadow-lg shadow-black/40' : 'bg-gradient-to-b from-black/80 to-transparent'"
  >
    <div class="flex h-16 items-center gap-6 px-4 md:px-12">
      <NuxtLink to="/browse" class="shrink-0">
        <AppLogo />
      </NuxtLink>

      <nav class="hidden items-center gap-5 text-sm md:flex">
        <NuxtLink
          v-for="l in links"
          :key="l.to"
          :to="l.to"
          class="text-white/70 transition hover:text-white"
          active-class="!text-white font-semibold"
        >
          {{ l.label }}
        </NuxtLink>
      </nav>

      <div class="ml-auto flex items-center gap-3">
        <NuxtLink
          v-if="!isPremium"
          to="/family#plan"
          class="hidden rounded-sm border border-white/30 px-2.5 py-1 text-xs font-semibold text-white/80 transition hover:border-white hover:text-white sm:inline-block"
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
            class="flex items-center gap-2 rounded-sm"
            :aria-expanded="menuOpen"
            aria-haspopup="menu"
            @click="menuOpen = !menuOpen"
          >
            <img
              v-if="user?.avatarUrl"
              :src="user.avatarUrl"
              :alt="user.name"
              class="h-8 w-8 rounded-sm object-cover"
              referrerpolicy="no-referrer"
            >
            <span
              v-else
              class="flex h-8 w-8 items-center justify-center rounded-sm bg-brand text-xs font-bold"
            >{{ initials }}</span>
            <svg class="hidden h-3 w-3 text-white transition md:block" :class="menuOpen ? 'rotate-180' : ''" viewBox="0 0 12 12" fill="currentColor"><path d="M6 8L1 3h10z" /></svg>
          </button>

          <Transition name="fade">
            <div
              v-if="menuOpen"
              class="absolute right-0 mt-3 w-60 rounded-sm border border-white/10 bg-black/95 py-2 text-sm shadow-2xl"
              role="menu"
            >
              <div class="border-b border-white/10 px-4 py-2">
                <p class="truncate font-semibold">{{ user?.name }}</p>
                <p class="truncate text-xs text-muted">{{ family?.name }}</p>
              </div>
              <NuxtLink to="/family" class="block px-4 py-2 text-white/80 hover:bg-white/10 hover:text-white" role="menuitem">{{ $t('nav.manageFamily') }}</NuxtLink>
              <NuxtLink to="/family#plan" class="block px-4 py-2 text-white/80 hover:bg-white/10 hover:text-white" role="menuitem">{{ $t('nav.planBilling') }}</NuxtLink>
              <button type="button" class="block w-full px-4 py-2 text-left text-white/80 hover:bg-white/10 hover:text-white" role="menuitem" @click="logout">
                {{ $t('nav.signOut') }}
              </button>
            </div>
          </Transition>
        </div>

        <button type="button" class="md:hidden" :aria-label="$t('nav.menu')" @click="mobileOpen = !mobileOpen">
          <svg class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
      </div>
    </div>

    <nav v-if="mobileOpen" class="flex flex-col border-t border-white/10 px-4 py-2 md:hidden">
      <NuxtLink
        v-for="l in links"
        :key="l.to"
        :to="l.to"
        class="py-2 text-white/80"
        active-class="!text-white font-semibold"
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
