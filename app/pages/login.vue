<script setup lang="ts">
definePageMeta({ auth: false })

const { t } = useI18n()
useSeoMeta({ title: () => t('login.title') })

const route = useRoute()
const error = computed(() => {
  const e = route.query.error as string | undefined
  if (!e) return null
  const names: Record<string, string> = { google: 'Google', microsoft: 'Microsoft', x: 'X' }
  return t('login.failed', { provider: names[e] ?? e })
})
</script>

<template>
  <div class="relative flex min-h-screen items-center justify-center overflow-hidden px-4">
    <div class="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_left,rgba(229,9,20,0.35),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(245,158,11,0.2),transparent_55%)]" />
    <div class="absolute right-4 top-4">
      <LanguageSelect />
    </div>
    <div class="w-full max-w-md rounded-md border border-white/10 bg-black/70 p-8 shadow-2xl backdrop-blur">
      <NuxtLink to="/" class="inline-block"><AppLogo size="md" /></NuxtLink>
      <h1 class="mt-6 text-2xl font-bold">{{ $t('login.title') }}</h1>
      <p class="mt-1 text-sm text-white/60">
        {{ $t('login.subtitle') }}
      </p>

      <p v-if="error" class="mt-4 rounded-sm border border-brand/50 bg-brand/10 px-3 py-2 text-sm text-red-200">
        {{ error }}
      </p>

      <div class="mt-6">
        <SocialLoginButtons />
      </div>

      <p class="mt-6 text-xs text-white/40">
        {{ $t('login.inviteHint') }}
      </p>
    </div>
  </div>
</template>
