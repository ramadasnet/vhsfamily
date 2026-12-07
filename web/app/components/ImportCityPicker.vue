<script setup lang="ts">
import type { CitySuggestion } from '~~/shared/types'

const selected = defineModel<CitySuggestion | null>({ required: true })
const props = defineProps<{ disabled?: boolean }>()
const id = useId()
const query = ref('')
const results = ref<CitySuggestion[]>([])
const status = ref<'idle' | 'loading' | 'success' | 'error'>('idle')
const { data } = useFetch<{ enabled: boolean }>('/api/locations/cities', { key: 'city-search-availability' })

watch([query, () => props.disabled], ([value, disabled], _previous, onCleanup) => {
  results.value = []
  status.value = 'idle'
  const q = value.trim()
  if (q.length < 2 || selected.value || disabled) return
  status.value = 'loading'
  const controller = new AbortController()
  const timer = setTimeout(async () => {
    try {
      const response = await $fetch<{ cities: CitySuggestion[] }>('/api/locations/cities', {
        query: { q },
        signal: controller.signal,
        retry: 1,
        retryDelay: 1150,
      })
      if (controller.signal.aborted) return
      results.value = response.cities
      status.value = 'success'
    } catch {
      if (!controller.signal.aborted) status.value = 'error'
    }
  }, 400)
  onCleanup(() => {
    clearTimeout(timer)
    controller.abort()
  })
})

function select(city: CitySuggestion) {
  selected.value = city
  query.value = ''
  results.value = []
  status.value = 'idle'
}
</script>

<template>
  <section v-if="data?.enabled" class="space-y-2 rounded-md border border-ink/15 bg-surface-2 p-4">
    <label :for="selected ? undefined : id" class="block text-sm font-bold uppercase tracking-wider text-muted">{{ $t('location.fallbackHeading') }}</label>
    <p :id="`${id}-hint`" class="text-sm text-muted">{{ $t('location.fallbackHint') }}</p>
    <div v-if="selected" class="space-y-1 rounded-sm border border-sage/40 p-3">
      <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span class="break-words font-semibold">{{ selected.name }}</span>
        <button type="button" :disabled="disabled" class="text-sm font-semibold text-brand underline underline-offset-2 disabled:opacity-40" @click="selected = null">{{ $t('location.clearCity') }}</button>
      </div>
      <LocationProviderCredit :provider="selected.provider" />
    </div>
    <template v-else>
      <input :id="id" v-model="query" type="search" :disabled="disabled" maxlength="100" autocomplete="off" :aria-describedby="`${id}-hint`" :placeholder="$t('location.searchCity')" class="w-full rounded-sm border border-ink/25 bg-surface px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-sage disabled:opacity-40" @keydown.enter.prevent />
      <div role="status" class="text-sm text-muted">
        <template v-if="status === 'loading'">{{ $t('location.searching') }}</template>
        <template v-else-if="status === 'error'">{{ $t('location.searchError') }}</template>
        <template v-else-if="status === 'success' && !results.length">{{ $t('location.noCities') }}</template>
      </div>
      <template v-if="results.length">
        <ul class="divide-y divide-ink/10 rounded-sm border border-ink/15">
          <li v-for="city in results" :key="city.token">
            <button type="button" class="w-full px-3 py-2 text-left text-sm font-semibold hover:bg-sage/10 focus-visible:outline-2 focus-visible:outline-sage" @click="select(city)">{{ city.name }}</button>
          </li>
        </ul>
        <LocationProviderCredit v-if="results[0]" :provider="results[0].provider" />
      </template>
    </template>
  </section>
</template>
