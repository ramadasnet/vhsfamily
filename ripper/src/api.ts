import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

// Types mirrored from src-tauri/src/model.rs (camelCase over IPC).
export interface Profile {
  name: string
  email: string | null
  familyName: string
  role: string
}

export interface CaptureDevice {
  name: string
  kind: 'video' | 'audio' | 'simulated'
  profile: string
}

export type JobStatus = 'queued' | 'encoding' | 'uploading' | 'done' | 'failed' | 'cancelled'

export interface JobView {
  id: string
  albumName: string
  title: string
  status: JobStatus
  error: string | null
  progress: number
  sizeBytes: number
}

export interface CaptureView {
  device: string
  output: string
  elapsedSec: number
}

export interface AppStateView {
  siteUrl: string
  standard: 'ntsc' | 'pal'
  me: Profile | null
  ffmpeg: 'missing' | 'downloading' | 'ready'
  capture: CaptureView | null
  jobs: JobView[]
}

export interface ProbeResult {
  durationSec: number
  width: number
  height: number
}

export interface SegmentSpec {
  title: string
  start: number
  end: number
}

export const api = {
  appState: () => invoke<AppStateView>('app_state'),
  setSiteUrl: (url: string) => invoke<void>('set_site_url', { url }),
  startLogin: () => invoke<void>('start_login'),
  submitLoginCode: (code: string) => invoke<Profile>('submit_login_code', { code }),
  logout: () => invoke<void>('logout'),
  listDevices: () => invoke<CaptureDevice[]>('list_devices'),
  setStandard: (standard: string) => invoke<void>('set_standard', { standard }),
  ensureFfmpeg: () => invoke<string>('ensure_ffmpeg'),
  startCapture: (video: string, audio: string | null, standard: string, simulated: boolean) =>
    invoke<CaptureView>('start_capture', { video, audio, standard, simulated }),
  stopCapture: () => invoke<string>('stop_capture'),
  probe: (path: string) => invoke<ProbeResult>('probe', { path }),
  queueSegments: (albumName: string, master: string, segments: SegmentSpec[], deinterlace: boolean) =>
    invoke<JobView[]>('queue_segments', { albumName, master, segments, deinterlace }),
  retryJob: (id: string) => invoke<void>('retry_job', { id }),
  cancelJob: (id: string) => invoke<void>('cancel_job', { id }),
  clearFinished: () => invoke<void>('clear_finished'),
  hideWindow: () => invoke<void>('hide_window'),
}

export const events = {
  onAuthChanged: (cb: (me: Profile | null) => void): Promise<UnlistenFn> => listen('auth-changed', e => cb(e.payload as Profile | null)),
  onAuthError: (cb: (msg: string) => void): Promise<UnlistenFn> => listen('auth-error', e => cb(e.payload as string)),
  onAuthExpired: (cb: () => void): Promise<UnlistenFn> => listen('auth-expired', cb),
  onCaptureProgress: (cb: (elapsedSec: number) => void): Promise<UnlistenFn> =>
    listen<{ elapsedSec: number }>('capture-progress', e => cb(e.payload.elapsedSec)),
  onCaptureEnded: (cb: (r: { ok: boolean; output: string; simulated: boolean; error: string }) => void): Promise<UnlistenFn> =>
    listen('capture-ended', e => cb(e.payload as { ok: boolean; output: string; simulated: boolean; error: string })),
  onJobsChanged: (cb: (jobs: JobView[]) => void): Promise<UnlistenFn> =>
    listen<JobView[]>('jobs-changed', e => cb(e.payload)),
  onJobProgress: (cb: (job: JobView) => void): Promise<UnlistenFn> =>
    listen<JobView>('job-progress', e => cb(e.payload)),
  onFfmpegStatus: (cb: (s: string) => void): Promise<UnlistenFn> => listen<string>('ffmpeg-status', e => cb(e.payload)),
  onFfmpegProgress: (cb: (p: { done: number; total: number | null }) => void): Promise<UnlistenFn> =>
    listen('ffmpeg-progress', e => cb(e.payload as { done: number; total: number | null })),
}
