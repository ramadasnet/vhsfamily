<script setup lang="ts">
definePageMeta({ auth: false })

const chatUrl = 'https://chat.ragpulse.dev/chat/khDIqvskSL0p7Awl'
const { t } = useI18n()
useSeoMeta({ title: () => t('nav.help'), description: () => t('help.intro') })
</script>

<template>
  <div class="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
    <iframe
      :src="chatUrl"
      :title="$t('help.chatTitle')"
      allow="clipboard-write"
      class="block h-[max(32rem,65dvh)] w-full rounded-md border border-ink/15 bg-surface-2"
    />
  </div>
</template>
