# Highlights engine

Makes an album's highlights film in a container: measures photos and videos, chooses the moments, and renders them. It isn't deployed or used by the app yet.

- `engine/`: Python around ffmpeg, libheif, OpenCV (YuNet) and Silero VAD. `server.py` takes jobs over HTTP: `analyze`, `choose`, `stills`, `render`.
- `src/gateway.ts`: the Worker entrypoint between a container and R2. In deployment, the container configuration disables internet access; the container holds no credentials and only reaches the files listed for its film.
- A film is always rendered from a _cut list_ (`cut_list` in `engine/select.py`). A re-edit changes the list and renders again.
- A container can disappear at any moment: keep what a job returns, and post the job again to a new container.

```sh
docker build -t highlights .
docker run --rm --network none -v "$PWD:/app" -w /app highlights python3 -m unittest discover -s tests
bun test tests
```

The image contains ffmpeg with x264 (GPL): keep it in a private registry.
