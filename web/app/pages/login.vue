<script setup lang="ts">
definePageMeta({ auth: false })

const { t } = useI18n()
useSeoMeta({ title: () => t('login.title') })

const route = useRoute()
const error = computed(() => {
  const e = route.query.error as string | undefined
  if (!e) return null
  const names: Record<string, string> = { google: 'Google', apple: 'Apple', microsoft: 'Microsoft' }
  return t('login.failed', { provider: names[e] ?? e })
})
</script>

<template>
  <div class="relative flex min-h-screen items-center justify-center px-4 py-24">
    <div class="absolute right-4 top-4">
      <LanguageSelect />
    </div>
    <div class="w-full max-w-md rounded-lg border border-ink/15 bg-surface-2 p-6 shadow-sm sm:p-10">
      <NuxtLink to="/" class="inline-block"><AppLogo size="md" /></NuxtLink>
      <h1 class="mt-8 text-3xl">{{ $t('login.title') }}</h1>
      <p class="mt-2 text-sm leading-relaxed text-muted">
        {{ $t('login.subtitle') }}
      </p>

      <p v-if="error" class="mt-4 rounded-sm border border-brand/50 bg-brand/10 px-3 py-2 text-sm text-red-800" role="alert">
        {{ error }}
      </p>

      <div class="mt-6">
        <SocialLoginButtons :redirect="typeof route.query.redirect === 'string' ? route.query.redirect : undefined" />
      </div>

      <p class="mt-6 border-t border-ink/15 pt-5 text-xs leading-relaxed text-muted">
        {{ $t('login.inviteHint') }}
      </p>
      <div class="flex flex-wrap gap-x-4 text-xs font-semibold text-muted">
        <NuxtLink to="/terms" class="inline-flex min-h-11 items-center underline hover:text-brand">{{ $t('legal.terms') }}</NuxtLink>
        <NuxtLink to="/privacy" class="inline-flex min-h-11 items-center underline hover:text-brand">{{ $t('legal.privacy') }}</NuxtLink>
      </div>
    </div>
  </div>
</template>
