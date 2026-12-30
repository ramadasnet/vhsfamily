<script setup lang="ts">
definePageMeta({ auth: false })

const { t } = useI18n()
useSeoMeta({ title: () => t('nav.features'), description: () => t('features.intro') })

const platforms = ['web', 'ios', 'android'] as const
const groups = [
  { id: 'library', rows: [
    { id: 'albums', available: platforms },
    { id: 'upload', available: platforms },
    { id: 'queue', available: ['ios', 'android'] },
    { id: 'google', available: ['web'] },
    { id: 'manage', available: ['web'] },
  ] },
  { id: 'watch', rows: [
    { id: 'play', available: platforms },
    { id: 'resume', available: platforms },
    { id: 'record', available: ['web'] },
    { id: 'filters', available: ['web'] },
    { id: 'download', available: ['web'] },
  ] },
  { id: 'create', rows: [
    { id: 'covers', available: ['web'] },
    { id: 'movies', available: ['ios', 'android'] },
    { id: 'trips', available: ['ios', 'android'] },
  ] },
  { id: 'account', rows: [
    { id: 'invite', available: platforms },
    { id: 'billing', available: ['web'] },
    { id: 'languages', available: platforms },
  ] },
] as const
</script>

<template>
  <div class="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
    <h1 class="text-5xl sm:text-6xl">{{ $t('nav.features') }}</h1>
    <p class="mt-3 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">{{ $t('features.intro') }}</p>

    <table class="mt-8 w-full border-collapse text-left text-sm sm:mt-10 sm:text-base">
      <caption class="sr-only">{{ $t('features.comparison') }}</caption>
      <thead class="border-b-2 border-ink/25 bg-surface-3">
        <tr>
          <th scope="col" class="w-[52%] px-2 py-3 sm:px-4">{{ $t('features.feature') }}</th>
          <th scope="col" class="px-1 py-3 text-center">{{ $t('features.web') }}</th>
          <th scope="col" class="px-1 py-3 text-center">iOS</th>
          <th scope="col" class="px-1 py-3 text-center">Android</th>
        </tr>
      </thead>
      <tbody v-for="group in groups" :key="group.id">
        <tr class="border-b border-ink/15 bg-surface-2">
          <th scope="rowgroup" colspan="4" class="px-2 pb-2 pt-4 font-serif text-xl font-medium sm:px-4">{{ $t(`features.groups.${group.id}`) }}</th>
        </tr>
        <tr v-for="row in group.rows" :key="row.id" class="border-b border-ink/15">
          <th scope="row" class="px-2 py-2.5 font-normal sm:px-4">{{ $t(`features.rows.${row.id}`) }}</th>
          <td v-for="platform in platforms" :key="platform" class="px-1 py-2.5 text-center">
            <span v-if="row.available.some(value => value === platform)" class="font-semibold text-sage">
              <span aria-hidden="true">✓</span><span class="sr-only">{{ $t('features.available') }}</span>
            </span>
            <span v-else class="text-muted">
              <span aria-hidden="true">—</span><span class="sr-only">{{ $t('features.unavailable') }}</span>
            </span>
          </td>
        </tr>
      </tbody>
    </table>
    <p class="mt-3 text-sm text-muted">{{ $t('features.deviceNote') }}</p>

    <section class="mt-9 flex flex-wrap items-center justify-between gap-4 border-t border-ink/15 pt-6" aria-labelledby="ripper-title">
      <div>
        <h2 id="ripper-title" class="text-2xl">{{ $t('features.ripperTitle') }}</h2>
        <p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">{{ $t('features.ripperText') }}</p>
      </div>
      <NuxtLink to="/downloads" class="button-secondary">{{ $t('downloads.title') }}</NuxtLink>
    </section>
  </div>
</template>
