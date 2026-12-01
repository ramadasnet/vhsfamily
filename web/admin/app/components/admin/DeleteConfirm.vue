<script setup lang="ts">
const props = defineProps<{open: boolean; title: string; busy: boolean; error?: string}>()
defineEmits<{close: []; confirm: []}>()
const dialog = ref<HTMLDialogElement | null>(null)
const titleId = useId()
watch([() => props.open, dialog], ([open, element]) => {
    if (open && element && !element.open) element.showModal()
    else if (!open && element?.open) element.close()
}, {flush: "post"})
</script>

<template>
    <Teleport to="body"><dialog ref="dialog" :aria-labelledby="titleId" class="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-lg border border-ink/15 bg-surface-2 p-6 text-ink shadow-xl backdrop:bg-ink/60" @cancel.prevent="!busy && $emit('close')" @click.self="!busy && $emit('close')">
        <h2 :id="titleId" class="text-2xl">{{ title }}</h2><p class="mt-3 text-sm leading-relaxed text-muted"><slot /> This cannot be undone.</p><p v-if="error" class="mt-4 text-sm text-brand" role="alert">{{ error }}</p>
        <div class="mt-6 flex flex-wrap justify-end gap-3"><button class="button-secondary" :disabled="busy" @click="$emit('close')">Cancel</button><button class="button-primary disabled:opacity-50" :disabled="busy" @click="$emit('confirm')">{{ busy ? 'Deleting…' : 'Delete permanently' }}</button></div>
    </dialog></Teleport>
</template>
