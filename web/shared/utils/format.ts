export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds)) return ''
  const s = Math.floor(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  return `${m}:${String(sec).padStart(2, '0')}`
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = bytes
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`
}

export function formatDate(ts: number | string | Date | null | undefined, opts?: Intl.DateTimeFormatOptions): string {
  if (!ts) return ''
  const d = ts instanceof Date ? ts : new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString(undefined, opts ?? { year: 'numeric', month: 'short', day: 'numeric' })
}

export function formatYear(ts: number | null | undefined): string {
  if (!ts) return ''
  return String(new Date(ts).getFullYear())
}

/** Strip the file extension and turn `my_holiday-video` into `My holiday video`. */
export function titleFromFilename(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '')
  const spaced = base.replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!spaced) return 'Untitled video'
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}
