<script setup lang="ts">
defineProps<{pending?: boolean; error?: unknown}>()
defineEmits<{retry: []}>()
</script>

<template>
    <div v-if="pending" class="rounded-lg border border-ink/10 bg-surface-2 p-8 text-muted" role="status" aria-live="polite">Loading…</div>
    <div v-else-if="error" class="rounded-lg border border-brand/30 bg-surface-2 p-6" role="alert"><p>We couldn’t load this information. Please try again.</p><button class="button-secondary mt-4" @click="$emit('retry')">Try again</button></div>
    <slot v-else />
</template>
