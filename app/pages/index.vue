<script setup lang="ts">
definePageMeta({ auth: false })
useSeoMeta({ title: 'Your family videos, streamed like a movie night' })

const features = [
  {
    title: 'Every memory in one place',
    text: 'Upload from your phone or computer, or import straight from Google Photos. Everything is organised into albums.',
  },
  {
    title: 'Cinematic by default',
    text: 'Each album gets its own AI-painted cover, inspired by the moments inside. Browse it like your favourite streaming service.',
  },
  {
    title: 'Watch it your way',
    text: 'Add a vintage, black & white or VHS look while you watch. Pick up where you left off on any device.',
  },
  {
    title: 'Made for families',
    text: 'Invite parents, kids and grandparents into one shared family space. Free for up to 3 albums and 20 videos.',
  },
]
</script>

<template>
  <div class="relative min-h-screen overflow-hidden">
    <div class="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,rgba(229,9,20,0.35),transparent_60%),radial-gradient(ellipse_at_bottom_right,rgba(30,64,175,0.35),transparent_55%)]" />
    <div class="absolute inset-0 -z-10 bg-[linear-gradient(rgba(255,255,255,0.04)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.04)_1px,transparent_1px)] bg-[size:64px_64px] [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)]" />

    <header class="flex items-center justify-between px-6 py-6 md:px-12">
      <AppLogo size="md" />
      <NuxtLink to="/login" class="rounded-sm bg-brand px-4 py-1.5 text-sm font-bold transition hover:bg-brand-dark">Sign in</NuxtLink>
    </header>

    <section class="mx-auto flex max-w-4xl flex-col items-center px-6 pb-20 pt-16 text-center md:pt-28">
      <h1 class="text-4xl font-black leading-[1.05] tracking-tight md:text-7xl">
        Your family videos,<br>
        <span class="bg-gradient-to-r from-brand to-amber-400 bg-clip-text text-transparent">streamed like a movie night.</span>
      </h1>
      <p class="mt-6 max-w-2xl text-lg text-white/75 md:text-xl">
        VHS Family turns the shaky birthday clips and holiday footage on your phone into a private,
        Netflix-style library for the whole family.
      </p>
      <div class="mt-10 w-full max-w-sm">
        <SocialLoginButtons />
        <p class="mt-3 text-xs text-white/50">Free to start. No credit card needed.</p>
      </div>
    </section>

    <section class="mx-auto grid max-w-6xl gap-6 px-6 pb-24 md:grid-cols-2 md:px-12">
      <article
        v-for="f in features"
        :key="f.title"
        class="rounded-md border border-white/10 bg-white/[0.03] p-6 backdrop-blur-sm"
      >
        <h2 class="text-xl font-bold">{{ f.title }}</h2>
        <p class="mt-2 text-white/70">{{ f.text }}</p>
      </article>
    </section>
  </div>
</template>
