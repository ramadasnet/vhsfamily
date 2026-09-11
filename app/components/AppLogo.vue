<script setup lang="ts">
defineProps<{ size?: 'sm' | 'md' | 'lg' }>()
</script>

<template>
  <span
    class="inline-flex items-baseline gap-1 font-black tracking-tight text-brand uppercase select-none"
    :class="{ 'text-xl': size === 'sm' || !size, 'text-3xl': size === 'md', 'text-5xl md:text-6xl': size === 'lg' }"
    style="font-family: 'Arial Black', Impact, 'Helvetica Neue', Arial, sans-serif; letter-spacing: -0.03em; text-shadow: 0 1px 0 rgba(0,0,0,.6);"
  >
    VHS<span class="text-white/90 font-extrabold">Family</span>
  </span>
</template>
