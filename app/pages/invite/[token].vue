<script setup lang="ts">
import type { InvitePreviewDTO } from '~~/shared/types'

definePageMeta({ auth: false })
const { t, date } = useI18n()
useSeoMeta({ title: () => t('invite.title') })

const route = useRoute()
const token = route.params.token as string
const { loggedIn, fetch: refreshSession } = useUserSession()
const { refresh: refreshMe, family } = useMe()

// Fetching the preview also sets the server cookie that links a fresh sign-up to this family.
const { data: invite, error } = await useFetch<InvitePreviewDTO>(`/api/invites/${token}`)

const accepting = ref(false)
const acceptError = ref<string | null>(null)

async function accept() {
  accepting.value = true
  acceptError.value = null
  try {
    await $fetch(`/api/invites/${token}/accept`, { method: 'POST' })
    await refreshSession()
    await refreshMe()
    clearNuxtData()
    await navigateTo('/browse')
  } catch (e) {
    acceptError.value = errorMessage(e)
  } finally {
    accepting.value = false
  }
}
</script>

<template>
  <div class="relative flex min-h-screen items-center justify-center overflow-hidden px-4">
    <div class="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,rgba(229,9,20,0.3),transparent_55%)]" />
    <div class="absolute right-4 top-4">
      <LanguageSelect />
    </div>
    <div class="w-full max-w-md rounded-md border border-white/10 bg-black/70 p-8 shadow-2xl backdrop-blur">
      <NuxtLink to="/" class="inline-block"><AppLogo size="md" /></NuxtLink>

      <template v-if="error || !invite">
        <h1 class="mt-6 text-2xl font-bold">{{ $t('invite.invalidTitle') }}</h1>
        <p class="mt-2 text-sm text-white/60">{{ $t('invite.invalidText') }}</p>
        <NuxtLink to="/" class="mt-6 inline-block rounded-sm bg-white px-4 py-2 text-sm font-bold text-black">{{ $t('invite.goHome') }}</NuxtLink>
      </template>

      <template v-else>
        <p class="mt-6 text-[11px] font-bold uppercase tracking-widest text-white/50">{{ $t('invite.youreInvited') }}</p>
        <h1 class="mt-1 text-2xl font-bold">{{ $t('invite.join', { family: invite.familyName }) }}</h1>
        <p class="mt-2 text-sm text-white/70">
          {{ $t('invite.invitedYou', { name: invite.invitedByName, count: invite.memberCount, members: $t('common.members', { count: invite.memberCount }) }) }}
          {{ $t('invite.validUntil', { date: date(invite.expiresAt) }) }}
        </p>

        <div v-if="!loggedIn" class="mt-6">
          <p class="mb-3 text-sm text-white/60">{{ $t('invite.signInToAccept') }}</p>
          <SocialLoginButtons compact />
        </div>

        <div v-else class="mt-6 space-y-3">
          <p v-if="family" class="rounded-sm border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-100">
            {{ $t('invite.currentFamily', { family: family.name, newFamily: invite.familyName }) }}
          </p>
          <button type="button" class="w-full rounded-sm bg-white py-2.5 font-bold text-black transition hover:bg-white/80 disabled:opacity-50" :disabled="accepting" @click="accept">
            {{ accepting ? $t('invite.joining') : $t('invite.join', { family: invite.familyName }) }}
          </button>
          <NuxtLink to="/browse" class="block text-center text-sm text-white/60 hover:text-white">{{ $t('invite.notNow') }}</NuxtLink>
          <p v-if="acceptError" class="text-sm text-red-300">{{ acceptError }}</p>
        </div>
      </template>
    </div>
  </div>
</template>
