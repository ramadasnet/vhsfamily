<script setup lang="ts">
import type { MessageKey } from '~~/shared/i18n'

definePageMeta({ auth: false })

const { t } = useI18n()
useSeoMeta({ title: () => t('landing.title') })

const features = computed(() => (['memories', 'cinematic', 'watch', 'families'] as const).map(id => ({
  title: t(`landing.features.${id}.title` as MessageKey),
  text: t(`landing.features.${id}.text` as MessageKey),
})))
</script>

<template>
  <div class="min-h-screen">
    <header class="mx-5 flex items-center justify-between gap-3 border-b border-ink/15 py-5 md:mx-12">
      <AppLogo />
      <div class="flex items-center gap-3">
        <LanguageSelect />
        <NuxtLink to="/login" class="button-secondary">{{ $t('nav.signIn') }}</NuxtLink>
      </div>
    </header>

    <section class="grid items-center gap-12 px-6 py-12 md:grid-cols-2 md:gap-16 md:px-12 md:py-20">
      <div class="max-w-xl">
        <p class="eyebrow mb-5">{{ $t('landing.eyebrow') }}</p>
        <h1 class="text-5xl leading-[1.08] lg:text-7xl">
          {{ $t('landing.heroLead') }}
          <span class="italic text-brand">{{ $t('landing.heroAccent') }}</span>
        </h1>
        <p class="mt-6 max-w-lg text-base leading-relaxed text-muted lg:text-lg">
          {{ $t('landing.heroSub') }}
        </p>
        <div class="mt-8 max-w-sm">
          <SocialLoginButtons />
          <p class="mt-4 text-center text-xs text-muted">{{ $t('landing.freeNote') }}</p>
          <NuxtLink to="/downloads" class="mt-2 flex min-h-11 items-center justify-center text-sm font-semibold text-brand underline underline-offset-4 hover:text-brand-dark">
            {{ $t('downloads.title') }}
          </NuxtLink>
        </div>
      </div>

      <div class="mx-auto w-full max-w-lg px-3 py-6" aria-hidden="true">
        <div class="relative isolate">
          <div class="absolute inset-0 -z-10 rotate-6 rounded-sm border border-ink/15 bg-surface-3" />
          <div class="-rotate-3 rounded-sm border border-ink/15 bg-surface-2 p-3 pb-6 shadow-sm">
            <div class="aspect-[6/4.6] overflow-hidden"><MemoryIllustration /></div>
            <p class="mt-5 text-center font-serif text-2xl italic text-ink">{{ $t('landing.keepsake') }}</p>
          </div>
          <div class="absolute inset-x-0 -top-7 mx-auto h-10 w-28 rotate-[-8deg] bg-[#d4c39b]/70" />
        </div>
        <p class="eyebrow mt-9 text-center">{{ $t('landing.privateNote') }}</p>
      </div>
    </section>

    <section class="mx-6 grid border-y border-ink/15 py-4 sm:grid-cols-2 md:mx-12 lg:grid-cols-4">
      <article
        v-for="(f, index) in features"
        :key="f.title"
        class="px-2 py-6 sm:px-5"
      >
        <span class="mb-4 block font-serif text-sm italic text-brand">0{{ index + 1 }}</span>
        <h2 class="text-xl">{{ f.title }}</h2>
        <p class="mt-3 text-sm leading-relaxed text-muted">{{ f.text }}</p>
      </article>
    </section>
    <AppFooter />
  </div>
</template>
