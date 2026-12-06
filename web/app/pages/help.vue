<script setup lang="ts">
definePageMeta({ auth: false })

const chatUrl = 'https://chat.ragpulse.dev/chat/khDIqvskSL0p7Awl'
// RAGPulse only allows framing from these hosts (its CSP frame-ancestors); elsewhere we show just the direct link.
const embedHosts = new Set(['vhsfamily.com', 'www.vhsfamily.com'])
const canEmbed = embedHosts.has(useRequestURL().hostname)
const { t } = useI18n()
useSeoMeta({ title: () => t('nav.help'), description: () => t('help.intro') })
</script>

<template>
  <div class="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
    <h1 class="text-5xl sm:text-6xl">{{ $t('nav.help') }}</h1>
    <p class="mt-3 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">{{ $t('help.intro') }}</p>
    <a :href="chatUrl" target="_blank" rel="noopener noreferrer" class="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-brand underline underline-offset-4">
      {{ $t('help.openChat') }} <span aria-hidden="true">↗</span>
    </a>
    <iframe
      v-if="canEmbed"
      :src="chatUrl"
      :title="$t('help.chatTitle')"
      allow="clipboard-write"
      class="mt-3 block h-[max(32rem,65dvh)] w-full rounded-md border border-ink/15 bg-surface-2"
    />
  </div>
</template>
