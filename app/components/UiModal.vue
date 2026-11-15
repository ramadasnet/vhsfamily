<script setup lang="ts">
const props = defineProps<{
  open: boolean
  title?: string
  size?: 'sm' | 'md' | 'lg'
}>()
const emit = defineEmits<{ close: [] }>()

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.open) emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        @click.self="emit('close')"
      >
        <div
          class="w-full rounded-md border border-white/10 bg-surface-2 shadow-2xl"
          :class="{ 'max-w-md': size === 'sm', 'max-w-xl': size === 'md' || !size, 'max-w-3xl': size === 'lg' }"
          role="dialog"
          aria-modal="true"
        >
          <div v-if="title || $slots.header" class="flex items-center justify-between border-b border-white/10 px-6 py-4">
            <slot name="header">
              <h2 class="text-lg font-bold">{{ title }}</h2>
            </slot>
            <button type="button" class="rounded-full p-1 text-white/60 hover:bg-white/10 hover:text-white" :aria-label="$t('player.close')" @click="emit('close')">
              <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          <div class="px-6 py-5">
            <slot />
          </div>
          <div v-if="$slots.footer" class="flex justify-end gap-2 border-t border-white/10 px-6 py-4">
            <slot name="footer" />
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style>
.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.2s ease;
}
.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}
</style>
