# VHS Family - Ripper

Native desktop app that rips VHS tapes and pushes the videos to a VHSFamily
album. Currently targets Windows 11; the codebase is structured so the capture
backend can be swapped for the future macOS app.

## Stack

- **Core:** Rust (Tauri 2) — device detection, ffmpeg capture, resumable
  upload queue, auth token storage, tray.
- **UI:** Vue 3 + Tailwind CSS 4 (same styling conventions as the web app).

## Flow

1. Sign in via the system browser (`vhsfamily://` deep link exchanges a
   one-time code for a sealed app token stored in app data).
2. Pick the capture device (DirectShow on Windows) and tape format.
3. ffmpeg captures the whole tape to a crash-safe `.mkv` master.
4. Preview and split the master into titled segments.
5. Name the album → mp4 segments upload through the site's multipart API in
   the background; the queue survives restarts and local files are deleted
   when done.

## Develop

```sh
bun install
bun run dev        # vite dev server on :3010
cargo build        # in src-tauri, run inside a vcvars64 shell
bunx tauri dev     # or: run target/debug/vhs-ripper.exe after cargo build
```

ffmpeg is downloaded on first run, not bundled. The version and its SHA-256 are
pinned in `src-tauri/src/ffmpeg.rs`; update both together. A simulated `Demo tape`
device is always listed so the pipeline can be exercised without hardware.

## macOS port notes

- Replace `ffmpeg::list_devices` / `capture_args` DirectShow logic with
  AVFoundation equivalents (ffmpeg supports `-f avfoundation`).
- Everything else (auth, queue, upload, UI) is platform-agnostic.
