# Changelog

## 26.536.131

- Premium is now free for every family until March 1, 2027.
- Family owners can subscribe to Premium from the Pricing and Plan & billing pages while it is still free.

## 26.535.2220

- iPhone app: make an album's highlights film in the cloud, with free music or your own, then change it once, save it to the album or to Photos (still disabled by default). Making it on the device stays the default.

## 26.535.2212

- Android: make an album's highlights film in the cloud, without downloading its photos and videos first. Choose the mood, length and music or upload your own, change the film once, and save it to the album (still disabled by default). Making films on the phone stays the default.
- Android: the mood buttons no longer get squashed in Portuguese.

## 26.535.305

- Updated dependencies.

## 26.534.220

- Cloud album highlights on the website: make a highlights film from the album page, choose its mood, length and music, watch it, change it once, download it, and save it to the album (still disabled by default).
- Get an email when your highlights film is ready.
- Dialogs keep their title and buttons in view while you scroll.
- Removed the "AI video story" preview from the album page.

## 26.534.218

- Cloud album highlights: choose one of ten free music tracks or upload your own, and re-edits can change the music (still disabled by default).
- The default monthly spending cap for cloud highlights is now $15, down from $25. It counts only what making the films costs.

## 26.534.57

- Windows Ripper: a recording that stops early (unplugged device, full disk) is kept, so you can edit and upload what was captured.
- Windows Ripper: the original recording is deleted only after every clip has been checked.
- Windows Ripper: safer sign-in, a verified ffmpeg download, and updated dependencies.

## 26.533.2346

- NEW! Added a read-only Settings page in the VHS Family admin showing all active backend settings and their `VHS_*` keys, with secret values redacted to configured or not set.

## 26.533.2134

- Added the cloud album highlights service and API (disabled by default).

## 26.533.1001

- NEW! Enter an email address when inviting someone to your family, and VHS Family emails the invitation. Works on the website and in the iOS and Android apps; the link is still there to copy or share.

## 26.533.303

- The Features page now lists photo uploads, and inviting and managing family members in the iOS and Android apps.
- Updated dependencies.

## 26.531.201

- Updated dependencies.

## 26.523.201

- Updated dependencies.

## 26.516.201

- Updated dependencies.

## 26.512.1335

- NEW! Delete your account from Account settings. Family owners can also delete the shared family library without deleting anyone else's account.
- NEW! Select and delete one or more videos from an album without deleting the album or its photos.

## 26.505.2005

- Added Umami analytics to the web app.

## 26.497.12330

- NEW! Choose an optional city for uploaded and imported media without GPS. Existing GPS takes priority.
- Show city names on the Timeline and media details with LocationIQ and Geoapify, while keeping OpenStreetMap links.

## 26.497.12310

- NEW! A Timeline groups family albums by month and shows map links for photos and videos with GPS.
- Read available GPS metadata from uploaded and imported files and show it in their details.

## 26.497.12246

- NEW! AI text helpers and covers can use OpenAI-compatible providers (OpenAI, Together, Groq, Mistral, DeepSeek, Ollama, vLLM, Cloudflare AI Gateway and others) through the new `ai_*` settings; providers without an image-generation endpoint require a separate image provider. OpenRouter stays the default and existing `openrouter_*` settings keep working.
- AI provider errors are logged with their status and reason and shown to users as a friendly message.

## 26.497.12230

- NEW! Photos can be uploaded and imported from Google Photos; they appear in a Photos section of each album and open in a viewer.
- NEW! Google Photos imports run in the background and keep going after you leave the page or close the browser; the import page shows their progress and can retry failed items.

## 26.497.12203

- Fixed Google Photos video imports failing with "All non-trailing parts must have the same length".

## 26.497.12139

- Fixed a crash when listing selected Google Photos videos for import.

## 26.497.12134

- Added Terms of Service and a Privacy Policy in English and Brazilian Portuguese.

## 26.497.12117

- The Help page now shows only the embedded support chat.
- The VHS Family logo opens the homepage even when signed in.
