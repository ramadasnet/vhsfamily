<script setup lang="ts">
const props = defineProps<{ compact?: boolean; redirect?: string; inviteToken?: string }>()
const redirectPath = computed(() => props.redirect?.startsWith('/') && !props.redirect.startsWith('//') && !/[\\\u0000-\u0020]/.test(props.redirect) ? props.redirect : null)
const inviteAction = computed(() => props.inviteToken ? `/api/invites/${encodeURIComponent(props.inviteToken)}/sign-in` : undefined)

const { t } = useI18n()
const { data: configured, error: providersError, refresh: retryProviders, status: providersStatus } = await useFetch('/api/auth/providers')
const providers = [
  { id: 'google', name: 'Google', href: '/auth/google' },
  { id: 'apple', name: 'Apple', href: '/auth/apple' },
  { id: 'microsoft', name: 'Microsoft', href: '/auth/microsoft' },
] as const
const availableProviders = computed(() => providers.filter(p => configured.value?.web.includes(p.id)))
</script>

<template>
  <component v-if="availableProviders.length" :is="inviteAction ? 'form' : 'div'" :action="inviteAction" :method="inviteAction ? 'post' : undefined" class="grid gap-3">
    <component
      v-for="p in availableProviders"
      :key="p.id"
      :is="inviteAction ? 'button' : 'a'"
      :href="inviteAction ? undefined : (redirectPath ? `${p.href}?redirect=${encodeURIComponent(redirectPath)}` : p.href)"
      :type="inviteAction ? 'submit' : undefined"
      :name="inviteAction ? 'provider' : undefined"
      :value="inviteAction ? p.id : undefined"
      class="flex min-h-11 items-center justify-center gap-3 rounded-md border border-ink/20 bg-surface-2 px-4 text-sm font-semibold text-ink transition hover:border-brand hover:bg-surface"
      :class="compact ? 'py-2 text-sm' : 'py-3'"
    >
      <!-- Google -->
      <svg v-if="p.id === 'google'" class="h-5 w-5" viewBox="0 0 48 48">
        <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.5l6.8-6.8C35.8 2.4 30.2 0 24 0 14.6 0 6.5 5.4 2.6 13.3l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
        <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-2.8-.4-4H24v7.6h12.7c-.3 2.1-1.7 5.3-4.8 7.4l7.4 5.7c4.4-4.1 7.2-10.1 7.2-16.7z" />
        <path fill="#FBBC05" d="M10.5 28.6A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.6l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.7l7.9-6.1z" />
        <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2 1.4-4.8 2.4-8.5 2.4-6.3 0-11.6-4.1-13.5-9.9l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
      </svg>
      <!-- Microsoft -->
      <svg v-else-if="p.id === 'microsoft'" class="h-5 w-5" viewBox="0 0 23 23">
        <rect width="10" height="10" x="1" y="1" fill="#F25022" /><rect width="10" height="10" x="12" y="1" fill="#7FBA00" />
        <rect width="10" height="10" x="1" y="12" fill="#00A4EF" /><rect width="10" height="10" x="12" y="12" fill="#FFB900" />
      </svg>
      <!-- Apple -->
      <svg v-else class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
        <path d="M17.1 12.3c0-2.1 1.7-3.2 1.8-3.3-1-1.5-2.7-1.7-3.3-1.8-1.4-.1-2.7.8-3.4.8-.7 0-1.8-.8-3-.8-1.6 0-3 1-3.9 2.4-1.7 2.9-.4 7.2 1.2 9.5.8 1.1 1.7 2.3 2.9 2.2 1.2 0 1.6-.7 3.1-.7 1.4 0 1.8.7 3 .7 1.3 0 2.1-1.1 2.9-2.2.9-1.3 1.3-2.5 1.3-2.6-.1 0-2.6-1-2.6-4.2zM14.7 5.7c.7-.9 1.2-2 1-3.2-1 .1-2.2.7-2.9 1.5-.7.8-1.3 2-1.1 3.1 1.1.1 2.3-.5 3-1.4z" />
      </svg>
      {{ t('login.continueWith', { provider: p.name }) }}
    </component>
  </component>
  <div v-else-if="providersError" class="grid gap-3 text-center text-sm text-ink" role="alert">
    <p>{{ t('login.providersFailed') }}</p>
    <button
      type="button"
      class="min-h-11 rounded-md border border-ink/20 bg-surface-2 px-4 font-semibold transition hover:border-brand hover:bg-surface disabled:opacity-60"
      :disabled="providersStatus === 'pending'"
      @click="retryProviders()"
    >
      {{ t('login.retry') }}
    </button>
  </div>
</template>
