<script setup lang="ts">
import livingRoom from '~/assets/living-room.jpg'

definePageMeta({ auth: false })

const { t } = useI18n()
const highlights = ['families', 'memories', 'watch'] as const

useSeoMeta({ title: () => t('landing.title'), description: () => t('landing.heroSub') })
</script>

<template>
  <section class="landing-hero" aria-labelledby="landing-title">
    <div class="landing-scene" aria-hidden="true">
      <img :src="livingRoom" alt="" width="1920" height="1088" fetchpriority="high">
    </div>
    <div class="landing-copy mx-auto w-full max-w-6xl px-5 sm:px-8">
      <h1 id="landing-title" class="text-[clamp(2.6rem,6vw,5.75rem)] leading-[1.03]">{{ $t('landing.title') }}</h1>
      <p class="mt-5 max-w-md text-base leading-relaxed text-[#f0dfc8] md:text-lg">{{ $t('landing.heroSub') }}</p>
      <div class="mt-7 flex flex-wrap gap-3">
        <NuxtLink to="/login" class="button-primary landing-start">{{ $t('landing.start') }}</NuxtLink>
        <NuxtLink to="/features" class="button-secondary landing-features">{{ $t('landing.seeFeatures') }}</NuxtLink>
      </div>
    </div>
  </section>

  <section class="mx-auto grid max-w-6xl divide-y divide-ink/15 px-5 sm:px-8 md:grid-cols-3 md:divide-x md:divide-y-0" :aria-label="$t('nav.features')">
    <article v-for="id in highlights" :key="id" class="py-5 md:p-6 md:first:pl-0">
      <h2 class="text-2xl">{{ $t(`landing.features.${id}.title`) }}</h2>
      <p class="mt-2 max-w-sm text-sm leading-relaxed text-muted">{{ $t(`landing.features.${id}.text`) }}</p>
    </article>
  </section>
</template>

<style scoped>
.landing-hero {
  position: relative;
  isolation: isolate;
  background: #22150f;
  color: #fff3df;
}

.landing-scene {
  position: relative;
  height: clamp(12rem, 54vw, 21rem);
}

.landing-scene img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: 67% 35%;
}

.landing-scene::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(transparent 63%, #22150f);
}

.landing-copy {
  position: relative;
  padding-block: 0.5rem 2.75rem;
}

.landing-copy h1 {
  max-width: 13ch;
}

.landing-start {
  background: #efad68;
  color: #22150f;
}

.landing-start:hover {
  background: #ffca8e;
}

.landing-features,
.landing-features:hover {
  border-color: #d4b49a;
  background: transparent;
  color: inherit;
}

.landing-features:hover {
  background: #fff3df20;
}

.landing-copy a:focus-visible {
  outline-color: #ffca8e;
}

@media (min-width: 768px) {
  .landing-scene {
    position: absolute;
    z-index: -1;
    inset: 0;
    height: auto;
  }

  .landing-scene img {
    object-position: 65% 38%;
  }

  .landing-scene::after {
    background: linear-gradient(90deg, #1a100cea 0%, #1a100cba 31%, #1a100c18 66%, transparent);
  }

  .landing-copy {
    padding-block: clamp(5rem, 9vw, 9rem);
  }
}
</style>
