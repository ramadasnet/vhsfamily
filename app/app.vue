<script setup lang="ts">
import { locales } from '~~/shared/i18n'

const config = useRuntimeConfig()
const route = useRoute()
const { locale } = useI18n()

useHead({
  titleTemplate: title => (title ? `${title} · ${config.public.appName}` : config.public.appName),
  htmlAttrs: { lang: locale },
  // Every language of a public page, so search engines can index and offer each one.
  link: computed(() => {
    if (route.meta.auth !== false) return []
    const url = (lang?: string) => `${config.public.siteUrl}${route.path}${lang ? `?lang=${lang}` : ''}`
    return [...locales.map(code => ({ rel: 'alternate' as const, hreflang: code, href: url(code) })), { rel: 'alternate' as const, hreflang: 'x-default', href: url() }]
  }),
})
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
