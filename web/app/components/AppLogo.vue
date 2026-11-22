<script setup lang="ts">
defineProps<{ size?: 'sm' | 'md' | 'lg' }>()
</script>

<template>
  <span
    class="inline-flex items-center gap-2 font-serif tracking-tight text-ink select-none"
    :class="{ 'text-xl': size === 'sm' || !size, 'text-3xl': size === 'md', 'text-5xl md:text-6xl': size === 'lg' }"
  >
    <svg class="h-[1.1em] w-[1.4em] text-brand" viewBox="0 0 36 28" fill="none" aria-hidden="true">
      <rect x="1" y="3" width="34" height="23" rx="4" stroke="currentColor" stroke-width="1.8" />
      <rect x="6" y="8" width="24" height="10" rx="4" fill="currentColor" fill-opacity=".12" />
      <circle cx="11" cy="13" r="3" stroke="currentColor" stroke-width="1.5" />
      <circle cx="25" cy="13" r="3" stroke="currentColor" stroke-width="1.5" />
      <path d="M12 22h12M14 13h8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
    </svg>
    <span>VHS<span class="italic text-brand">Family</span></span>
  </span>
</template>
