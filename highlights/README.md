# Highlights service and engine

Makes an album's highlights film in a Cloudflare Container: measures photos and videos, chooses the moments, optionally asks Workers AI for words or moment scores, and renders the film. Only deployed when `VHS_BUILD_HIGHLIGHTS=true`.

- `engine/`: Python around ffmpeg, libheif, OpenCV (YuNet) and Silero VAD. `server.py` takes jobs over HTTP: `analyze`, `choose`, `stills`, `render`.
- `src/index.ts`: the private Worker (`vhsfamily-highlights`, no public route) implementing `HighlightService` over a service binding, plus the `FilmContainer` Durable Object (inactivity timeout + budget hard-stop alarm).
- `src/gateway.ts`: the Worker entrypoint between a container and R2. In deployment, the container configuration disables internet access; the container holds no credentials and only reaches the files listed for its film.
- `src/models.ts`: Workers AI helpers for titles, captions and moment judging (Clef or chat JSON schema), sanitised and bounded by a per-step timeout.
- `wrangler.jsonc`: base config for `vhsfamily-highlights`; `web/scripts/configure-worker.ts` writes `wrangler.json` with the app's account and R2 bucket during `cd ../web && VHS_build_highlights=true bun run build:worker`.
- A film is always rendered from a _cut list_ (`cut_list` in `engine/select.py`). A re-edit changes the list and renders again.
- A container can disappear at any moment: keep what a job returns, and post the job again to a new container.

```sh
docker build -t highlights .
docker run --rm --network none -v "$PWD:/app" -w /app highlights python3 -m unittest discover -s tests
bun test tests
cd ../web && bunx --no-install tsc -p ../highlights
```

The image contains ffmpeg with x264 (GPL): keep it in a private registry.
