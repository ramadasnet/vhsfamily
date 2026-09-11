import type { VideoFilterPreset } from '~~/shared/types'

/**
 * Playback filters. Implemented with CSS `filter` on the <video> element plus
 * optional overlays, so they work on any browser without re-encoding.
 */
export const VIDEO_FILTERS: VideoFilterPreset[] = [
  {
    id: 'none',
    label: 'Original',
    description: 'No filter',
    css: 'none',
  },
  {
    id: 'vintage',
    label: 'Vintage',
    description: 'Warm faded tones with a soft vignette',
    css: 'sepia(0.45) contrast(1.05) brightness(1.02) saturate(0.85)',
    overlay: 'vignette',
  },
  {
    id: 'bw',
    label: 'Black & White',
    description: 'Classic monochrome',
    css: 'grayscale(1) contrast(1.1)',
  },
  {
    id: 'noir',
    label: 'Film Noir',
    description: 'High-contrast monochrome with grain',
    css: 'grayscale(1) contrast(1.35) brightness(0.9)',
    overlay: 'grain',
  },
  {
    id: 'vhs',
    label: 'VHS Tape',
    description: 'Scanlines and washed-out colours like a 90s camcorder',
    css: 'saturate(1.3) contrast(0.95) brightness(1.05) blur(0.3px)',
    overlay: 'vhs',
  },
  {
    id: 'super8',
    label: 'Super 8',
    description: 'Golden film look with heavy grain',
    css: 'sepia(0.3) saturate(1.4) contrast(1.1) hue-rotate(-8deg)',
    overlay: 'grain',
  },
  {
    id: 'cool',
    label: 'Cool',
    description: 'Crisp cinematic teal tint',
    css: 'saturate(1.1) contrast(1.08) hue-rotate(12deg) brightness(0.98)',
  },
  {
    id: 'dreamy',
    label: 'Dreamy',
    description: 'Soft, bright and slightly blurred',
    css: 'brightness(1.1) saturate(1.15) blur(0.6px) contrast(0.92)',
    overlay: 'vignette',
  },
]

const STORAGE_KEY = 'vhs:filter'

export function useVideoFilters() {
  const activeId = useState<string>('video-filter', () => 'none')

  onMounted(() => {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved && VIDEO_FILTERS.some(f => f.id === saved)) activeId.value = saved
  })

  const active = computed(() => VIDEO_FILTERS.find(f => f.id === activeId.value) ?? VIDEO_FILTERS[0]!)

  function setFilter(id: string) {
    activeId.value = id
    if (import.meta.client) localStorage.setItem(STORAGE_KEY, id)
  }

  return { filters: VIDEO_FILTERS, active, activeId, setFilter }
}
