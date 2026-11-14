<script setup lang="ts">
/**
 * Horizontal, Netflix-style scroller with hover arrows.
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
  el.scrollBy({ left: dir * el.clientWidth * 0.9, behavior: 'smooth' })
}

onMounted(() => {
  update()
  const ro = new ResizeObserver(update)
  if (scroller.value) ro.observe(scroller.value)
  onBeforeUnmount(() => ro.disconnect())
})
</script>

<template>
  <section class="group/row relative my-8">
    <div class="mb-2 flex items-end justify-between px-4 md:px-12">
      <div>
        <component
          :is="to ? 'NuxtLink' : 'h2'"
          :to="to"
          class="text-lg font-bold text-white/95 md:text-xl"
          :class="to ? 'inline-flex items-center gap-2 hover:text-white' : ''"
        >
          {{ title }}
          <span v-if="to" class="text-xs font-semibold text-sky-300 opacity-0 transition group-hover/row:opacity-100">{{ $t('browse.exploreAll') }}</span>
        </component>
        <p v-if="subtitle" class="text-xs text-muted">{{ subtitle }}</p>
      </div>
      <slot name="actions" />
    </div>

    <div class="relative">
      <button
        v-show="canLeft"
        type="button"
        class="absolute inset-y-0 left-0 z-20 hidden w-12 items-center justify-center bg-black/50 opacity-0 transition group-hover/row:opacity-100 md:flex"
        :aria-label="$t('player.scrollLeft')"
        @click="scrollBy(-1)"
      >
        <svg class="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M15 6l-6 6 6 6" /></svg>
      </button>
      <div
        ref="scroller"
        class="no-scrollbar flex snap-x gap-2 overflow-x-auto overflow-y-visible px-4 py-3 md:gap-3 md:px-12"
        @scroll.passive="update"
      >
        <slot />
      </div>
      <button
        v-show="canRight"
        type="button"
        class="absolute inset-y-0 right-0 z-20 hidden w-12 items-center justify-center bg-black/50 opacity-0 transition group-hover/row:opacity-100 md:flex"
        :aria-label="$t('player.scrollRight')"
        @click="scrollBy(1)"
      >
        <svg class="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 6l6 6-6 6" /></svg>
      </button>
    </div>
  </section>
</template>
