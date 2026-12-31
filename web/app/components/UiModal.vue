<script setup lang="ts">
const props = defineProps<{
  open: boolean
  title?: string
  size?: 'sm' | 'md' | 'lg'
}>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const titleId = useId()

// Native modal dialogs contain focus, make the page inert, and restore the opener.
watch([() => props.open, dialog], ([open, element]) => {
  if (open && element && !element.open) element.showModal()
  else if (!open && element?.open) element.close()
}, { flush: 'post' })
</script>

<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      :aria-labelledby="title || $slots.header ? titleId : undefined"
      class="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none bg-transparent p-4 text-ink backdrop:bg-black/60 backdrop:backdrop-blur-sm open:flex open:items-center open:justify-center"
      @cancel.prevent="emit('close')"
      @click.self="emit('close')"
    >
      <div
        class="max-h-[90dvh] w-full overflow-y-auto rounded-lg border border-ink/15 bg-surface-2 text-ink shadow-xl"
        :class="{ 'max-w-md': size === 'sm', 'max-w-xl': size === 'md' || !size, 'max-w-3xl': size === 'lg' }"
      >
        <div v-if="title || $slots.header" class="sticky top-0 z-10 flex items-center justify-between border-b border-ink/15 bg-surface-2 px-6 py-4">
          <div :id="titleId">
            <slot name="header">
              <h2 class="text-lg font-bold">{{ title }}</h2>
            </slot>
          </div>
          <button type="button" class="rounded-full p-1 text-muted hover:bg-ink/5 hover:text-ink" :aria-label="$t('player.close')" @click="emit('close')">
            <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div class="px-6 py-5">
          <slot />
        </div>
        <div v-if="$slots.footer" class="sticky bottom-0 z-10 flex flex-wrap justify-end gap-2 border-t border-ink/15 bg-surface-2 px-6 py-4">
          <slot name="footer" />
        </div>
      </div>
    </dialog>
  </Teleport>
</template>
