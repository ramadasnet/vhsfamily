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
  <div class="relative min-h-screen overflow-hidden">
    <div class="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,rgba(229,9,20,0.35),transparent_60%),radial-gradient(ellipse_at_bottom_right,rgba(30,64,175,0.35),transparent_55%)]" />
    <div class="absolute inset-0 -z-10 bg-[linear-gradient(rgba(255,255,255,0.04)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.04)_1px,transparent_1px)] bg-[size:64px_64px] [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)]" />

    <header class="flex items-center justify-between px-6 py-6 md:px-12">
      <AppLogo size="md" />
      <div class="flex items-center gap-3">
        <LanguageSelect />
        <NuxtLink to="/login" class="rounded-sm bg-brand px-4 py-1.5 text-sm font-bold transition hover:bg-brand-dark">{{ $t('nav.signIn') }}</NuxtLink>
      </div>
    </header>

    <section class="mx-auto flex max-w-4xl flex-col items-center px-6 pb-20 pt-16 text-center md:pt-28">
      <h1 class="text-4xl font-black leading-[1.05] tracking-tight md:text-7xl">
        {{ $t('landing.heroLead') }}<br>
        <span class="bg-gradient-to-r from-brand to-amber-400 bg-clip-text text-transparent">{{ $t('landing.heroAccent') }}</span>
      </h1>
      <p class="mt-6 max-w-2xl text-lg text-white/75 md:text-xl">
        {{ $t('landing.heroSub') }}
      </p>
      <div class="mt-10 w-full max-w-sm">
        <SocialLoginButtons />
        <p class="mt-3 text-xs text-white/50">{{ $t('landing.freeNote') }}</p>
      </div>
    </section>

    <section class="mx-auto grid max-w-6xl gap-6 px-6 pb-24 md:grid-cols-2 md:px-12">
      <article
        v-for="f in features"
        :key="f.title"
        class="rounded-md border border-white/10 bg-white/[0.03] p-6 backdrop-blur-sm"
      >
        <h2 class="text-xl font-bold">{{ f.title }}</h2>
        <p class="mt-2 text-white/70">{{ f.text }}</p>
      </article>
    </section>
  </div>
</template>
