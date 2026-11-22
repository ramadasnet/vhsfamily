<script setup lang="ts">
const props = defineProps<{page: number; pageSize: number; total: number}>()
defineEmits<{change: [page: number]}>()
const pages = computed(() => Math.max(1, Math.ceil(props.total / props.pageSize)))
</script>

<template>
    <nav aria-label="Pagination" class="mt-5 flex flex-wrap items-center justify-between gap-3 text-sm"><p class="text-muted">{{ total }} results · Page {{ page }} of {{ pages }}</p><div class="flex gap-2"><button class="button-secondary disabled:cursor-not-allowed disabled:opacity-40" :disabled="page <= 1" @click="$emit('change', page - 1)">Previous</button><button class="button-secondary disabled:cursor-not-allowed disabled:opacity-40" :disabled="page >= pages" @click="$emit('change', page + 1)">Next</button></div></nav>
</template>
