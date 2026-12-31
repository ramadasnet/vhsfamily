import { reactive } from 'vue'
import { api, events, type AppStateView, type CaptureDevice, type JobView, type Profile } from './api'
import { t } from './i18n'
import type { UnlistenFn } from '@tauri-apps/api/event'

export type View = 'login' | 'device' | 'record' | 'edit' | 'publish' | 'queue'

interface Session {
  master: string
  simulated: boolean
  durationSec: number
  width: number
  height: number
}

export const store = reactive({
  view: 'login' as View,
  siteUrl: '',
  standard: 'ntsc' as 'ntsc' | 'pal',
  me: null as Profile | null,
  ffmpeg: 'missing' as AppStateView['ffmpeg'],
  ffmpegProgress: null as { done: number; total: number | null } | null,
  devices: [] as CaptureDevice[],
  jobs: [] as JobView[],
  capture: null as { device: string; output: string; elapsedSec: number } | null,
  session: null as Session | null,
  pendingSegments: [] as { title: string; start: number; end: number }[],
  notice: '',
  busy: false,

  get activeJobs(): number {
    return this.jobs.filter(j => ['queued', 'encoding', 'uploading'].includes(j.status)).length
  },
})

let listeners: UnlistenFn[] = []

export async function initStore() {
  const state = await api.appState()
  store.siteUrl = state.siteUrl
  store.standard = state.standard
  store.me = state.me
  store.ffmpeg = state.ffmpeg
  store.jobs = state.jobs
  if (state.capture) {
    store.capture = state.capture
    store.view = 'record'
  } else {
    store.view = state.me ? 'device' : 'login'
  }

  listeners.forEach(u => u())
  listeners = await Promise.all([
    events.onAuthChanged(me => {
      store.me = me
      // Signing in again must not lose a running capture or an unsent recording.
      if (me) store.view = store.capture ? 'record' : store.session ? 'edit' : 'device'
      else store.view = 'login'
      store.notice = ''
    }),
    events.onAuthError(msg => {
      store.notice = msg
      store.busy = false
    }),
    events.onAuthExpired(() => {
      store.me = null
      store.view = 'login'
      store.notice = t('sessionExpired')
    }),
    events.onJobsChanged(jobs => (store.jobs = jobs)),
    events.onJobProgress(job => {
      const i = store.jobs.findIndex(j => j.id === job.id)
      if (i >= 0) store.jobs[i] = job
    }),
    events.onCaptureProgress(sec => {
      if (store.capture) store.capture.elapsedSec = sec
    }),
    events.onCaptureEnded(r => {
      store.capture = null
      if (r.ok) {
        // Whatever view is open, a new recording must never be left behind.
        if (store.session?.master !== r.output) {
          store.session = { master: r.output, simulated: r.simulated, durationSec: 0, width: 0, height: 0 }
        } else {
          store.session.simulated = r.simulated
        }
        if (r.error) store.notice = t('captureCutShort', { error: r.error.split('\n').pop() ?? '' })
        if (store.me) store.view = 'edit'
      } else {
        store.notice = r.error ? t('captureFailed', { error: r.error.split('\n').pop() ?? '' }) : t('captureFailedGeneric')
        if (store.me) store.view = 'device'
      }
    }),
    events.onFfmpegStatus(s => {
      store.ffmpeg = s.startsWith('error') ? 'missing' : (s as AppStateView['ffmpeg'])
      if (s.startsWith('error')) store.notice = s.slice(6)
    }),
    events.onFfmpegProgress(p => (store.ffmpegProgress = p)),
  ])

  if (!state.me && store.view !== 'login') store.view = 'login'
  if (store.ffmpeg === 'missing') api.ensureFfmpeg().catch(() => {})
}

export function go(view: View) {
  store.view = view
}
