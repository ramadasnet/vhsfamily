import type { VideoFilterPreset } from '~~/shared/types'

/**
 * Playback filters. Implemented with CSS `filter` on the <video> element plus
 * optional overlays, so they work on any browser without re-encoding.
 */
export const VIDEO_FILTERS: VideoFilterPreset[] = [
  {
    id: 'none',
    labelKey: 'filters.none.label',
    descriptionKey: 'filters.none.description',
    css: 'none',
  },
  {
    id: 'vintage',
    labelKey: 'filters.vintage.label',
    descriptionKey: 'filters.vintage.description',
    css: 'sepia(0.45) contrast(1.05) brightness(1.02) saturate(0.85)',
    overlay: 'vignette',
  },
  {
    id: 'bw',
    labelKey: 'filters.bw.label',
    descriptionKey: 'filters.bw.description',
    css: 'grayscale(1) contrast(1.1)',
  },
  {
    id: 'noir',
    labelKey: 'filters.noir.label',
    descriptionKey: 'filters.noir.description',
    css: 'grayscale(1) contrast(1.35) brightness(0.9)',
    overlay: 'grain',
  },
  {
    id: 'vhs',
    labelKey: 'filters.vhs.label',
    descriptionKey: 'filters.vhs.description',
    css: 'saturate(1.3) contrast(0.95) brightness(1.05) blur(0.3px)',
    overlay: 'vhs',
  },
  {
    id: 'super8',
    labelKey: 'filters.super8.label',
    descriptionKey: 'filters.super8.description',
    css: 'sepia(0.3) saturate(1.4) contrast(1.1) hue-rotate(-8deg)',
    overlay: 'grain',
  },
  {
    id: 'cool',
    labelKey: 'filters.cool.label',
    descriptionKey: 'filters.cool.description',
    css: 'saturate(1.1) contrast(1.08) hue-rotate(12deg) brightness(0.98)',
  },
  {
    id: 'dreamy',
    labelKey: 'filters.dreamy.label',
    descriptionKey: 'filters.dreamy.description',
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
