<script setup lang="ts">
// Language picker; the choice is kept in the `vhs_locale` cookie (see plugins/00.i18n.ts).
import { localeNames, locales, type Locale } from '~~/shared/i18n'

const { locale, setLocale } = useI18n()
const open = ref(false)
const root = ref<HTMLElement | null>(null)

async function choose(code: Locale) {
  open.value = false
  if (code !== locale.value) await setLocale(code)
}

function onOutside(event: PointerEvent) {
  if (open.value && root.value && !root.value.contains(event.target as Node)) open.value = false
}
onMounted(() => document.addEventListener('pointerdown', onOutside))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onOutside))
</script>

<template>
  <div ref="root" class="relative" @keydown.esc="open = false">
    <button
      type="button"
      class="flex min-h-11 items-center gap-1.5 rounded-sm px-2 text-xs font-semibold text-muted transition hover:text-brand"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-label="$t('common.language')"
      @click="open = !open"
    >
      <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
        <circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3z" />
      </svg>
      <span class="hidden sm:inline" :lang="locale">{{ localeNames[locale] }}</span>
      <svg class="h-3 w-3 transition" :class="open ? 'rotate-180' : ''" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M6 8L1 3h10z" /></svg>
    </button>

    <Transition name="fade">
      <div
        v-if="open"
        class="absolute right-0 z-50 mt-3 w-44 rounded-sm border border-ink/15 bg-surface-2 py-1 text-sm shadow-2xl"
        role="menu"
      >
        <button
          v-for="code in locales"
          :key="code"
          type="button"
          class="flex w-full items-center justify-between px-4 py-2 text-left text-ink hover:bg-ink/5 hover:text-ink"
          role="menuitemradio"
          :aria-checked="code === locale"
          :lang="code"
          @click="choose(code)"
        >
          {{ localeNames[code] }}
          <svg v-if="code === locale" class="h-4 w-4 text-brand" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 12l5 5L20 7" /></svg>
        </button>
      </div>
    </Transition>
  </div>
</template>
