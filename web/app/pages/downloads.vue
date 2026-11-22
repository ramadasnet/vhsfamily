<script setup lang="ts">
definePageMeta({ auth: false })

const { loggedIn } = useUserSession()
const { t } = useI18n()
const config = useRuntimeConfig().public

useSeoMeta({ title: () => t('downloads.title'), description: () => t('downloads.intro') })

function releaseUrl(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {
    return undefined
  }
}

const apps = [
  { id: 'ios', name: 'iOS', url: releaseUrl(config.iosTestflightUrl) },
  { id: 'android', name: 'Android', url: releaseUrl(config.androidApkUrl) },
  { id: 'windows', name: 'Windows', url: releaseUrl(config.windowsInstallerUrl) },
] as const
</script>

<template>
  <div>
    <header v-if="!loggedIn" class="mx-5 flex items-center justify-between gap-3 border-b border-ink/15 py-5 md:mx-12">
      <NuxtLink to="/"><AppLogo /></NuxtLink>
      <LanguageSelect />
    </header>

    <section class="mx-auto max-w-6xl px-5 py-12 md:px-12 md:py-20" aria-labelledby="downloads-title">
      <p class="eyebrow mb-4">{{ $t('downloads.eyebrow') }}</p>
      <h1 id="downloads-title" class="text-4xl sm:text-5xl">{{ $t('downloads.title') }}</h1>
      <p class="mt-4 max-w-xl text-base leading-relaxed text-muted md:text-lg">{{ $t('downloads.intro') }}</p>

      <ul class="mt-8 grid gap-4 md:mt-10 md:grid-cols-3">
        <li v-for="app in apps" :key="app.id" class="flex flex-col items-start rounded-lg border border-ink/15 bg-surface-2 p-5 shadow-sm lg:p-6">
          <p class="eyebrow">{{ $t(`downloads.${app.id}.channel`) }}</p>
          <h2 class="mt-2 text-2xl">{{ app.name }}</h2>
          <p class="mb-5 mt-2 text-sm leading-relaxed text-muted">{{ $t(`downloads.${app.id}.description`) }}</p>
          <a v-if="app.url" :href="app.url" class="button-primary mt-auto">
            {{ $t(`downloads.${app.id}.action`) }}
          </a>
          <p v-else class="mt-auto rounded-sm bg-surface px-3 py-2 text-sm font-medium text-muted">
            {{ $t('downloads.unavailable') }}
          </p>
        </li>
      </ul>
    </section>
    <AppFooter v-if="!loggedIn" />
  </div>
</template>
