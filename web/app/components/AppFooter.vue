<template>
  <footer class="mt-16 px-4 pb-10 pt-6 text-xs text-muted md:px-12">
    <div class="flex flex-wrap items-center justify-between gap-3 border-t border-ink/15 pt-6">
      <AppLogo size="sm" />
      <p>{{ $t('footer.tagline') }}</p>
      <NuxtLink v-if="$route.path !== '/downloads'" to="/downloads" class="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-4 hover:text-brand-dark">
        {{ $t('downloads.title') }}
      </NuxtLink>
    </div>
  </footer>
</template>
