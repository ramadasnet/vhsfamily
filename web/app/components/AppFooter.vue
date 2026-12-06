<template>
  <footer class="mt-16 px-4 pb-10 pt-6 text-xs text-muted md:px-12">
    <div class="flex flex-wrap items-center justify-between gap-3 border-t border-ink/15 pt-6">
      <NuxtLink to="/" class="inline-flex min-h-11 items-center"><AppLogo size="sm" /></NuxtLink>
      <nav :aria-label="$t('nav.menu')" class="flex flex-wrap gap-x-5 font-semibold text-muted">
        <NuxtLink to="/features" class="inline-flex min-h-11 items-center hover:text-brand">{{ $t('nav.features') }}</NuxtLink>
        <NuxtLink to="/pricing" class="inline-flex min-h-11 items-center hover:text-brand">{{ $t('nav.pricing') }}</NuxtLink>
        <NuxtLink to="/help" class="inline-flex min-h-11 items-center hover:text-brand">{{ $t('nav.help') }}</NuxtLink>
        <NuxtLink to="/downloads" class="inline-flex min-h-11 items-center hover:text-brand">{{ $t('downloads.title') }}</NuxtLink>
        <NuxtLink to="/terms" class="inline-flex min-h-11 items-center hover:text-brand">{{ $t('legal.terms') }}</NuxtLink>
        <NuxtLink to="/privacy" class="inline-flex min-h-11 items-center hover:text-brand">{{ $t('legal.privacy') }}</NuxtLink>
      </nav>
    </div>
  </footer>
</template>
