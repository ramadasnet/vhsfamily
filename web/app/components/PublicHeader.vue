<template>
  <header class="border-b border-ink/15">
    <div class="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 px-5 pt-2 sm:gap-x-6 sm:px-8 sm:py-3">
      <NuxtLink to="/" class="inline-flex min-h-11 items-center"><AppLogo /></NuxtLink>
      <nav :aria-label="$t('nav.menu')" class="order-last flex w-full items-center gap-5 sm:order-none sm:w-auto">
        <NuxtLink to="/features" class="public-nav-link" exact-active-class="public-nav-active">{{ $t('nav.features') }}</NuxtLink>
        <NuxtLink to="/pricing" class="public-nav-link" exact-active-class="public-nav-active">{{ $t('nav.pricing') }}</NuxtLink>
        <NuxtLink to="/help" class="public-nav-link" exact-active-class="public-nav-active">{{ $t('nav.help') }}</NuxtLink>
      </nav>
      <div class="flex items-center gap-1 sm:gap-3">
        <LanguageSelect />
        <NuxtLink to="/login" class="button-secondary !px-3">{{ $t('nav.signIn') }}</NuxtLink>
      </div>
    </div>
  </header>
</template>

<style scoped>
.public-nav-link {
  display: inline-flex;
  min-height: 2.75rem;
  align-items: center;
  border-bottom: 2px solid transparent;
  font-size: 0.875rem;
}

.public-nav-link:hover,
.public-nav-active {
  color: var(--color-brand);
}

.public-nav-active {
  border-bottom-color: currentColor;
}
</style>
