<script setup lang="ts">
import type { VideoDTO } from '~~/shared/types'

const props = defineProps<{
  video: VideoDTO
  autoplay?: boolean
  startAt?: number
}>()
const emit = defineEmits<{
  ended: []
  progress: [position: number, duration: number]
}>()

const { filters, active, activeId, setFilter } = useVideoFilters()

const root = ref<HTMLElement | null>(null)
const el = ref<HTMLVideoElement | null>(null)
const playing = ref(false)
const muted = ref(false)
const volume = ref(1)
const current = ref(0)
const duration = ref(0)
const buffered = ref(0)
const fullscreen = ref(false)
const controlsVisible = ref(true)
const filterMenu = ref(false)
const seeking = ref(false)
const loading = ref(true)
const error = ref<string | null>(null)
let hideTimer: ReturnType<typeof setTimeout> | undefined
let progressTimer: ReturnType<typeof setInterval> | undefined

const pct = computed(() => (duration.value ? (current.value / duration.value) * 100 : 0))
const bufferedPct = computed(() => (duration.value ? (buffered.value / duration.value) * 100 : 0))

function togglePlay() {
  const v = el.value
  if (!v) return
  if (v.paused) v.play().catch(() => {})
  else v.pause()
}

function onTime() {
  const v = el.value
  if (!v || seeking.value) return
  current.value = v.currentTime
  if (v.buffered.length) buffered.value = v.buffered.end(v.buffered.length - 1)
}

function onLoaded() {
  const v = el.value
  if (!v) return
  duration.value = v.duration
  loading.value = false
  if (props.startAt && props.startAt > 0 && props.startAt < v.duration - 5) v.currentTime = props.startAt
  if (props.autoplay) v.play().catch(() => {})
}

function seekTo(e: MouseEvent | TouchEvent) {
  const v = el.value
  const bar = e.currentTarget as HTMLElement
  if (!v || !bar) return
  const rect = bar.getBoundingClientRect()
  const x = 'touches' in e ? e.touches[0]!.clientX : e.clientX
  const ratio = Math.min(1, Math.max(0, (x - rect.left) / rect.width))
  v.currentTime = ratio * v.duration
  current.value = v.currentTime
}

function skip(sec: number) {
  const v = el.value
  if (!v) return
  v.currentTime = Math.min(v.duration, Math.max(0, v.currentTime + sec))
}

function toggleMute() {
  const v = el.value
  if (!v) return
  v.muted = !v.muted
  muted.value = v.muted
}

function setVolume(e: Event) {
  const v = el.value
  if (!v) return
  volume.value = Number((e.target as HTMLInputElement).value)
  v.volume = volume.value
  v.muted = volume.value === 0
  muted.value = v.muted
}

async function toggleFullscreen() {
  const container = root.value
  if (!container) return
  if (document.fullscreenElement) await document.exitFullscreen()
  else await container.requestFullscreen().catch(() => {})
}

function showControls() {
  controlsVisible.value = true
  clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    if (playing.value && !filterMenu.value) controlsVisible.value = false
  }, 2800)
}

function onKey(e: KeyboardEvent) {
  if ((e.target as HTMLElement)?.tagName === 'INPUT') return
  switch (e.key) {
    case ' ':
    case 'k':
      e.preventDefault()
      togglePlay()
      break
    case 'ArrowRight':
      skip(10)
      break
    case 'ArrowLeft':
      skip(-10)
      break
    case 'm':
      toggleMute()
      break
    case 'f':
      toggleFullscreen()
      break
    case 'Escape':
      filterMenu.value = false
      break
  }
  showControls()
}

function reportProgress() {
  const v = el.value
  if (!v || !v.duration) return
  emit('progress', v.currentTime, v.duration)
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  document.addEventListener('fullscreenchange', () => (fullscreen.value = !!document.fullscreenElement))
  progressTimer = setInterval(() => {
    if (playing.value) reportProgress()
  }, 10_000)
  showControls()
  // With SSR the browser may have fetched metadata before hydration attached our listeners.
  if (el.value && el.value.readyState >= 1) onLoaded()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  clearInterval(progressTimer)
  clearTimeout(hideTimer)
  reportProgress()
})
</script>

<template>
  <div
    ref="root"
    class="player relative h-full w-full select-none bg-black"
    :class="{ 'cursor-none': !controlsVisible }"
    @mousemove="showControls"
    @touchstart.passive="showControls"
    @click.self="togglePlay"
  >
    <video
      ref="el"
      :src="video.streamUrl"
      :poster="video.thumbnailUrl ?? undefined"
      class="h-full w-full object-contain"
      :style="{ filter: active.css }"
      playsinline
      preload="metadata"
      @play="playing = true; showControls()"
      @pause="playing = false; controlsVisible = true; reportProgress()"
      @timeupdate="onTime"
      @loadedmetadata="onLoaded"
      @durationchange="duration = el?.duration ?? 0"
      @waiting="loading = true"
      @playing="loading = false"
      @canplay="loading = false"
      @ended="playing = false; reportProgress(); emit('ended')"
      @error="error = $t('player.playError'); loading = false"
      @click="togglePlay"
    />

    <!-- Filter overlays -->
    <div v-if="active.overlay === 'vignette' || active.overlay === 'vhs'" class="fx-vignette pointer-events-none absolute inset-0" />
    <div v-if="active.overlay === 'grain' || active.overlay === 'vhs'" class="fx-grain pointer-events-none absolute inset-0" />
    <div v-if="active.overlay === 'scanlines' || active.overlay === 'vhs'" class="fx-scanlines pointer-events-none absolute inset-0" />
    <div v-if="active.overlay === 'vhs'" class="fx-vhs-bar pointer-events-none absolute inset-x-0" />

    <!-- Loading / error -->
    <div v-if="loading && !error" class="pointer-events-none absolute inset-0 flex items-center justify-center">
      <span class="h-14 w-14 animate-spin rounded-full border-4 border-white/20 border-t-brand" />
    </div>
    <div v-if="error" class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 p-6 text-center">
      <p class="text-lg font-semibold">{{ error }}</p>
      <a :href="video.streamUrl" download class="rounded-sm bg-white px-4 py-2 text-sm font-semibold text-black">{{ $t('player.downloadInstead') }}</a>
    </div>

    <!-- Big play button when paused -->
    <button
      v-if="!playing && !loading && !error"
      type="button"
      class="absolute left-1/2 top-1/2 flex h-20 w-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-black shadow-2xl transition hover:scale-105"
      :aria-label="$t('player.play')"
      @click="togglePlay"
    >
      <svg class="ml-1 h-10 w-10" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
    </button>

    <!-- Controls -->
    <div
      class="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-4 pb-4 pt-16 transition-opacity duration-300 md:px-8"
      :class="controlsVisible ? 'opacity-100' : 'opacity-0'"
    >
      <!-- Progress bar -->
      <div
        class="group/bar relative mb-3 h-1.5 w-full cursor-pointer rounded bg-white/25 transition hover:h-2.5"
        role="slider"
        :aria-valuenow="Math.round(pct)"
        aria-valuemin="0"
        aria-valuemax="100"
        @click="seekTo"
      >
        <div class="absolute inset-y-0 left-0 rounded bg-white/40" :style="{ width: `${bufferedPct}%` }" />
        <div class="absolute inset-y-0 left-0 rounded bg-brand" :style="{ width: `${pct}%` }">
          <span class="absolute -right-2 top-1/2 h-4 w-4 -translate-y-1/2 scale-0 rounded-full bg-brand shadow transition group-hover/bar:scale-100" />
        </div>
      </div>

      <div class="flex items-center gap-3 md:gap-5">
        <button type="button" class="ctl" :aria-label="playing ? $t('player.pause') : $t('player.play')" @click="togglePlay">
          <svg v-if="!playing" class="h-7 w-7" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
          <svg v-else class="h-7 w-7" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z" /></svg>
        </button>
        <button type="button" class="ctl hidden sm:block" :aria-label="$t('player.back10')" @click="skip(-10)">
          <svg class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 109-9H8" /><path d="M11 1L8 3l3 2" /><text x="8" y="16" font-size="7" fill="currentColor" stroke="none" font-weight="700">10</text></svg>
        </button>
        <button type="button" class="ctl hidden sm:block" :aria-label="$t('player.forward10')" @click="skip(10)">
          <svg class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 11-9-9h4" /><path d="M13 1l3 2-3 2" /><text x="8" y="16" font-size="7" fill="currentColor" stroke="none" font-weight="700">10</text></svg>
        </button>

        <div class="group/vol flex items-center gap-2">
          <button type="button" class="ctl" :aria-label="muted ? $t('player.unmute') : $t('player.mute')" @click="toggleMute">
            <svg v-if="muted || volume === 0" class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 5L6 9H3v6h3l5 4zM22 9l-6 6M16 9l6 6" /></svg>
            <svg v-else class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 5L6 9H3v6h3l5 4zM15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13" /></svg>
          </button>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            :value="muted ? 0 : volume"
            class="w-0 accent-brand opacity-0 transition-all group-hover/vol:w-20 group-hover/vol:opacity-100"
            :aria-label="$t('player.volume')"
            @input="setVolume"
          >
        </div>

        <span class="text-xs tabular-nums text-white/80 md:text-sm">{{ formatDuration(current) }} / {{ formatDuration(duration) }}</span>

        <div class="ml-auto flex items-center gap-3 md:gap-5">
          <div class="relative">
            <button
              type="button"
              class="ctl flex items-center gap-1.5 rounded-sm border border-white/30 px-2.5 py-1 text-xs font-semibold"
              :class="activeId !== 'none' ? 'border-brand text-white' : ''"
              aria-haspopup="menu"
              :aria-expanded="filterMenu"
              @click="filterMenu = !filterMenu"
            >
              <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="12" r="6" /><circle cx="15" cy="12" r="6" /></svg>
              <span class="hidden sm:inline">{{ $t('player.filter') }}:</span> {{ $t(active.labelKey) }}
            </button>
            <Transition name="fade">
              <div
                v-if="filterMenu"
                class="absolute bottom-full right-0 mb-3 w-72 rounded-sm border border-white/10 bg-black/95 p-2 shadow-2xl"
                role="menu"
              >
                <p class="px-2 pb-2 pt-1 text-[11px] font-bold uppercase tracking-wider text-white/50">{{ $t('player.lookFeel') }}</p>
                <button
                  v-for="f in filters"
                  :key="f.id"
                  type="button"
                  class="flex w-full items-start gap-3 rounded-sm px-2 py-2 text-left transition hover:bg-white/10"
                  :class="f.id === activeId ? 'bg-white/10' : ''"
                  role="menuitemradio"
                  :aria-checked="f.id === activeId"
                  @click="setFilter(f.id); filterMenu = false"
                >
                  <span class="mt-0.5 h-8 w-12 shrink-0 overflow-hidden rounded-sm bg-surface-3">
                    <img v-if="video.thumbnailUrl" :src="video.thumbnailUrl" alt="" class="h-full w-full object-cover" :style="{ filter: f.css }">
                  </span>
                  <span class="min-w-0">
                    <span class="block text-sm font-semibold">{{ $t(f.labelKey) }}</span>
                    <span class="block truncate text-xs text-white/60">{{ $t(f.descriptionKey) }}</span>
                  </span>
                  <svg v-if="f.id === activeId" class="ml-auto mt-1 h-4 w-4 shrink-0 text-brand" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 12l5 5L20 7" /></svg>
                </button>
              </div>
            </Transition>
          </div>

          <button type="button" class="ctl" :aria-label="fullscreen ? $t('player.exitFullscreen') : $t('player.fullscreen')" @click="toggleFullscreen">
            <svg v-if="!fullscreen" class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
            <svg v-else class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></svg>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ctl {
  color: rgba(255, 255, 255, 0.85);
  transition: color 0.15s ease, transform 0.15s ease;
}
.ctl:hover {
  color: #fff;
  transform: scale(1.1);
}

.fx-vignette {
  background: radial-gradient(ellipse at center, rgba(0, 0, 0, 0) 55%, rgba(0, 0, 0, 0.55) 100%);
}

.fx-grain {
  opacity: 0.18;
  mix-blend-mode: overlay;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 1 0'/></filter><rect width='200' height='200' filter='url(%23n)'/></svg>");
  background-size: 200px 200px;
  animation: grain 0.5s steps(4) infinite;
}
@keyframes grain {
  0% { background-position: 0 0; }
  25% { background-position: -40px 30px; }
  50% { background-position: 30px -50px; }
  75% { background-position: -20px -20px; }
  100% { background-position: 50px 40px; }
}

.fx-scanlines {
  background: repeating-linear-gradient(to bottom, rgba(0, 0, 0, 0) 0px, rgba(0, 0, 0, 0) 2px, rgba(0, 0, 0, 0.18) 3px, rgba(0, 0, 0, 0.18) 4px);
  mix-blend-mode: multiply;
}

.fx-vhs-bar {
  height: 14%;
  background: linear-gradient(to bottom, rgba(255, 255, 255, 0) 0%, rgba(255, 255, 255, 0.08) 45%, rgba(255, 255, 255, 0) 100%);
  animation: vhs-roll 7s linear infinite;
  mix-blend-mode: screen;
}
@keyframes vhs-roll {
  0% { top: 100%; }
  100% { top: -14%; }
}
</style>
