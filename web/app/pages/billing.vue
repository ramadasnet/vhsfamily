<script setup lang="ts">
const {t, date} = useI18n()
useSeoMeta({title: () => t("family.planTitle")})

const route = useRoute()
const {isOwner, refresh: refreshMe} = useMe()
const {data, refresh} = await useFetch("/api/family/billing")
const family = computed(() => data.value!.family)
const isDev = import.meta.dev
const billingNotice = computed(() => route.query.billing === "premium" || route.query.billing === "credits")
const planName = computed(() => t(family.value.plan === "premium" ? "family.plans.premium" : "family.plans.free"))
// Creem's webhook can land after the checkout redirect, so poll briefly until the plan or credits change.
let billingPoll: ReturnType<typeof setTimeout> | undefined
onMounted(() => {
    if (!billingNotice.value) return
    const before = JSON.stringify([data.value?.family.plan, data.value?.creditBalance, data.value?.subscription?.status])
    let attempts = 0
    const poll = async () => {
        await refresh()
        const after = JSON.stringify([data.value?.family.plan, data.value?.creditBalance, data.value?.subscription?.status])
        if (after === before && ++attempts < 6 && billingNotice.value) billingPoll = setTimeout(poll, 2000)
    }
    poll()
})
onBeforeUnmount(() => clearTimeout(billingPoll))

const extraAiCreations = computed(() => {
    const billing = data.value
    if (billing?.creditBalance == null || billing.aiCreditPrice <= 0) return null
    return Math.floor(billing.creditBalance / billing.aiCreditPrice)
})

const subscriptionStatus = computed(() => {
    const status = data.value?.subscription?.status
    const labels: Record<string, string> = {
        active: t("family.subscriptionActive"),
        trialing: t("family.subscriptionTrialing"),
        past_due: t("family.subscriptionPastDue"),
        scheduled_cancel: t("family.subscriptionScheduledCancel"),
        canceled: t("family.subscriptionCanceled"),
        paused: t("family.subscriptionPaused"),
        unpaid: t("family.subscriptionUnpaid")
    }
    return status && Object.hasOwn(labels, status) ? labels[status] : t("family.subscriptionUnavailable")
})

const planMessage = ref<string | null>(null)
const planBusy = ref(false)
async function changePlan(plan: "free" | "premium") {
    planBusy.value = true
    planMessage.value = null
    try {
        const res = await $fetch<{url?: string; plan?: string; dev?: boolean}>("/api/family/plan", {method: "POST", body: {plan}})
        if (res.url) {
            window.location.href = res.url
            return
        }
        await Promise.all([refresh(), refreshMe()])
        if (res.dev) planMessage.value = t("family.planSwitched", {plan})
    } catch (e) {
        planMessage.value = errorMessage(e)
    } finally {
        planBusy.value = false
    }
}

async function buyCredits() {
    planBusy.value = true
    planMessage.value = null
    try {
        const res = await $fetch<{url?: string}>("/api/family/credits", {method: "POST"})
        if (res.url) {
            window.location.href = res.url
            return
        }
    } catch (e) {
        planMessage.value = errorMessage(e)
    } finally {
        planBusy.value = false
    }
}
</script>

<template>
    <div v-if="data" class="mx-auto max-w-4xl px-4 pb-20 pt-8 md:px-8">
        <p class="text-[11px] font-bold uppercase tracking-widest text-muted">{{ family.name }}</p>
        <h1 class="mt-1 text-3xl font-black md:text-4xl">{{ $t("family.planTitle") }}</h1>
        <p v-if="billingNotice" class="mt-4 rounded-sm border border-emerald-400/40 bg-emerald-400/10 px-3 py-2 text-sm text-emerald-800" role="status">{{ $t("family.billingNotice") }}</p>

        <section class="mt-6 rounded-md border border-ink/15 bg-surface-2 p-5">
            <p class="text-[11px] font-bold uppercase tracking-widest text-muted">{{ $t("family.currentPlan") }}</p>
            <h2 class="mt-1 text-xl font-bold">{{ $t("family.planBadge", {plan: planName}) }}</h2>
            <p v-if="family.promoEndsAt" class="mt-2 text-sm text-muted">{{ $t("family.promoNote", {date: date(family.promoEndsAt - 1, {day: "numeric", month: "long", year: "numeric", timeZone: "UTC"})}) }}</p>
            <p v-else-if="data.hasSubscription" class="mt-2 text-sm text-muted">{{ $t("family.subscriptionStatus", {status: subscriptionStatus}) }}</p>
            <p v-else class="mt-2 text-sm text-muted">{{ $t("family.noSubscription") }}</p>
            <p v-if="data.subscription?.periodEndsAt && !family.promoEndsAt" class="mt-1 text-sm text-muted">
                {{ $t("family.billingPeriodEnds", {date: date(data.subscription.periodEndsAt, {dateStyle: "long"})}) }}
            </p>
            <p v-if="extraAiCreations !== null" class="mt-1 text-sm text-muted">{{ $t("family.aiCredits", {count: extraAiCreations}) }}</p>
        </section>

        <section class="mt-8" aria-labelledby="compare-plans">
            <h2 id="compare-plans" class="text-xl font-bold">{{ $t("family.comparePlans") }}</h2>
            <div class="mt-3 grid gap-4 md:grid-cols-2">
                <div class="rounded-md border p-5" :class="family.plan === 'free' ? 'border-brand bg-surface-2' : 'border-ink/15'">
                    <p class="text-lg font-bold">{{ $t("family.plans.free") }}</p>
                    <p class="text-sm text-muted">{{ $t("family.freeTagline") }}</p>
                    <ul class="mt-4 space-y-1.5 text-sm text-ink">
                        <li>✓ {{ $t("family.freeFeatAlbums", {max: PLAN_LIMITS.free.maxAlbums}) }}</li>
                        <li>✓ {{ $t("family.freeFeatVideos", {max: PLAN_LIMITS.free.maxVideos}) }}</li>
                        <li>✓ {{ $t("family.freeFeatMembers") }}</li>
                        <li>✓ {{ $t("family.freeFeatAi", {max: PLAN_LIMITS.free.includedAiCreations}) }}</li>
                        <li>✓ {{ $t("family.freeFeatFilters") }}</li>
                    </ul>
                </div>
                <div class="relative overflow-hidden rounded-md border p-5" :class="family.plan === 'premium' ? 'border-amber-400 bg-amber-400/5' : 'border-ink/15'">
                    <div class="absolute -right-10 -top-10 h-32 w-32 rounded-full bg-amber-400/20 blur-2xl" />
                    <p class="text-lg font-bold">{{ $t("family.plans.premium") }}</p>
                    <p class="text-sm text-muted">{{ $t("family.premiumTagline") }}</p>
                    <ul class="mt-4 space-y-1.5 text-sm text-ink">
                        <li>✓ {{ $t("family.premiumFeatUnlimited") }}</li>
                        <li>✓ {{ $t("family.premiumFeatSize", {size: formatBytes(PLAN_LIMITS.premium.maxVideoBytes)}) }}</li>
                        <li>✓ {{ $t("family.premiumFeatStorage", {size: formatBytes(PLAN_LIMITS.premium.includedStorageBytes)}) }}</li>
                        <li>✓ {{ $t("family.premiumFeatAi", {max: PLAN_LIMITS.premium.includedAiCreations}) }}</li>
                        <li>✓ {{ $t("family.premiumFeatFree") }}</li>
                        <li>✓ {{ $t("family.premiumFeatStories") }}</li>
                    </ul>
                    <div v-if="isOwner" class="mt-4 flex flex-wrap gap-2">
                        <button v-if="family.plan === 'free'" type="button" class="rounded-sm bg-amber-400 px-4 py-2 text-sm font-bold text-black transition hover:bg-amber-300 disabled:opacity-50" :disabled="planBusy" @click="changePlan('premium')">
                            {{ $t("family.upgrade") }}
                        </button>
                        <button v-else-if="!family.promoEndsAt" type="button" class="rounded-sm bg-ink/5 px-4 py-2 text-sm font-semibold transition hover:bg-ink/5 disabled:opacity-50" :disabled="planBusy" @click="changePlan('free')">{{ $t("family.manage") }}</button>
                        <button v-if="data.canBuyCredits" type="button" class="rounded-sm bg-ink/5 px-4 py-2 text-sm font-semibold transition hover:bg-ink/5 disabled:opacity-50" :disabled="planBusy" @click="buyCredits">
                            {{ $t("family.buyCredits") }}
                        </button>
                    </div>
                    <p v-else class="mt-4 text-xs text-muted">{{ $t("family.ownerOnly") }}</p>
                    <p v-if="planMessage" class="mt-3 text-sm text-amber-800">{{ planMessage }}</p>
                    <p v-if="isDev" class="mt-2 text-[11px] text-muted">{{ $t("family.devNote") }}</p>
                </div>
            </div>
        </section>
    </div>
</template>
