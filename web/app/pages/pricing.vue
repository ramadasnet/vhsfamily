<script setup lang="ts">
import { formatBytes } from '~~/shared/utils/format'
import { PLAN_LIMITS, PREMIUM_PROMO_ENDS_AT, premiumPromoActive } from '~~/shared/utils/plans'

definePageMeta({ auth: false })

const { t, date } = useI18n()
const { loggedIn } = useUserSession()
const { family, isOwner, pending, refresh } = useMe()
const { planBusy, planMessage, changePlan } = usePlanCheckout()

useSeoMeta({ title: () => t('nav.pricing'), description: () => t('pricing.intro') })

const promo = useState('pricing-promo', () => premiumPromoActive())
const promoDate = computed(() => date(PREMIUM_PROMO_ENDS_AT - 1, { dateStyle: 'long', timeZone: 'UTC' }))
const alreadyPremium = computed(() => family.value?.plan === 'premium' && !family.value.promoEndsAt)
const { free, premium } = PLAN_LIMITS
const rows = computed(() => [
  { id: 'albums', free: free.maxAlbums, premium: t('pricing.unlimited') },
  { id: 'videos', free: free.maxVideos, premium: t('pricing.unlimited') },
  { id: 'file', free: formatBytes(free.maxVideoBytes), premium: formatBytes(premium.maxVideoBytes) },
  { id: 'storage', free: t('pricing.withinLimits'), premium: formatBytes(premium.includedStorageBytes) },
  { id: 'covers', free: t('pricing.lifetime', { count: free.includedAiCreations }), premium: t('pricing.monthly', { count: premium.includedAiCreations }) },
  { id: 'extras', free: t('pricing.aiCredits'), premium: t('pricing.aiAndStorage') },
] as const)
</script>

<template>
  <div class="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
    <h1 class="text-5xl sm:text-6xl">{{ $t('nav.pricing') }}</h1>
    <p class="mt-3 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">{{ $t('pricing.intro') }}</p>
    <p v-if="promo" class="mt-7 border-l-4 border-brand bg-surface-3 px-4 py-3 text-sm font-semibold">
      {{ $t('family.promoNote', { date: promoDate }) }}
    </p>

    <div class="mt-6 grid gap-4 sm:grid-cols-2">
      <section class="flex flex-col items-start border border-ink/15 bg-surface-2 p-5 sm:p-7">
        <h2 class="text-3xl">{{ $t('family.plans.free') }}</h2>
        <p class="mb-5 mt-2 text-sm leading-relaxed text-muted">{{ $t('pricing.freePrice') }}</p>
        <NuxtLink :to="loggedIn ? '/browse' : '/login'" class="button-secondary mt-auto">
          {{ $t(loggedIn ? 'pricing.openLibrary' : 'landing.start') }}
        </NuxtLink>
      </section>
      <section class="flex flex-col items-start border border-brand/35 bg-[#f3e5d6] p-5 sm:p-7">
        <h2 class="text-3xl">{{ $t('family.plans.premium') }}</h2>
        <p class="mb-5 mt-2 text-sm leading-relaxed text-muted">{{ $t('pricing.premiumPrice') }}</p>
        <NuxtLink v-if="!loggedIn" :to="{ path: '/login', query: { redirect: '/pricing' } }" class="button-primary mt-auto">
          {{ $t('pricing.signInToSubscribe') }}
        </NuxtLink>
        <NuxtLink v-else-if="alreadyPremium" to="/billing" class="button-secondary mt-auto">{{ $t('nav.planBilling') }}</NuxtLink>
        <button v-else-if="isOwner" type="button" class="button-primary mt-auto disabled:opacity-50" :disabled="planBusy" @click="changePlan('premium', refresh)">
          {{ $t(planBusy ? 'pricing.openingCheckout' : 'common.goPremium') }}
        </button>
        <p v-else-if="pending" class="mt-auto text-sm text-muted" role="status">{{ $t('pricing.loadingPlan') }}</p>
        <p v-else-if="family" class="mt-auto text-sm text-muted">{{ $t('family.ownerOnly') }}</p>
        <NuxtLink v-else to="/billing" class="button-secondary mt-auto">{{ $t('nav.planBilling') }}</NuxtLink>
        <p v-if="planMessage" class="mt-3 text-sm text-brand-dark" role="alert">{{ planMessage }}</p>
      </section>
    </div>

    <section class="mt-8" aria-labelledby="compare-plans">
      <h2 id="compare-plans" class="text-2xl">{{ $t('family.comparePlans') }}</h2>
      <table class="mt-3 w-full border-collapse text-left text-sm sm:text-base" aria-labelledby="compare-plans">
        <thead class="border-b-2 border-ink/25 bg-surface-3">
          <tr>
            <th scope="col" class="w-[38%] px-2 py-3 sm:px-4">{{ $t('features.feature') }}</th>
            <th scope="col" class="w-[28%] px-2 py-3 sm:px-4">{{ $t('family.plans.free') }}</th>
            <th scope="col" class="px-2 py-3 sm:px-4">{{ $t('family.plans.premium') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.id" class="border-b border-ink/15">
            <th scope="row" class="px-2 py-2.5 font-medium sm:px-4">{{ $t(`pricing.rows.${row.id}`) }}</th>
            <td class="px-2 py-2.5 text-muted sm:px-4">{{ row.free }}</td>
            <td class="px-2 py-2.5 sm:px-4">{{ row.premium }}</td>
          </tr>
        </tbody>
      </table>
    </section>
  </div>
</template>
