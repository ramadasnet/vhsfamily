<script setup lang="ts">
/**
 * A shelf of memories with touch scrolling and keyboard-accessible arrows.
 * Put any cards in the default slot.
 */
defineProps<{
  title: string
  to?: string
  subtitle?: string
}>()

const scroller = ref<HTMLElement | null>(null)
const canLeft = ref(false)
const canRight = ref(false)

function update() {
  const el = scroller.value
  if (!el) return
  canLeft.value = el.scrollLeft > 8
  canRight.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 8
}

function scrollBy(dir: 1 | -1) {
  const el = scroller.value
  if (!el) return
  el.scrollBy({ left: dir * el.clientWidth * 0.9, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
}

onMounted(() => {
  update()
  const ro = new ResizeObserver(update)
  if (scroller.value) ro.observe(scroller.value)
  onBeforeUnmount(() => ro.disconnect())
})
</script>

<template>
  <section class="relative my-10">
    <div class="mb-3 flex items-end justify-between gap-3 px-4 md:px-12">
      <div>
        <h2 class="text-2xl text-ink md:text-3xl">
          <NuxtLink v-if="to" :to="to" class="transition hover:text-brand">{{ title }}</NuxtLink>
          <template v-else>{{ title }}</template>
        </h2>
        <p v-if="subtitle" class="mt-1 text-sm text-muted">{{ subtitle }}</p>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <NuxtLink v-if="to" :to="to" class="mr-1 py-2 text-xs font-semibold text-brand">{{ $t('browse.exploreAll') }}</NuxtLink>
        <slot name="actions" />
        <button type="button" class="hidden h-11 w-11 items-center justify-center rounded-full border border-ink/20 bg-surface-2 text-ink disabled:opacity-30 md:flex" :disabled="!canLeft" :aria-label="$t('player.scrollLeft')" @click="scrollBy(-1)">←</button>
        <button type="button" class="hidden h-11 w-11 items-center justify-center rounded-full border border-ink/20 bg-surface-2 text-ink disabled:opacity-30 md:flex" :disabled="!canRight" :aria-label="$t('player.scrollRight')" @click="scrollBy(1)">→</button>
      </div>
    </div>

    <div class="relative">
      <div
        ref="scroller"
        class="no-scrollbar flex snap-x gap-4 overflow-x-auto px-4 py-2 md:gap-5 md:px-12"
        @scroll.passive="update"
      >
        <slot />
      </div>
    </div>
  </section>
</template>
