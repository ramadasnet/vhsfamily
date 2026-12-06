# Changelog

## 26.497.12206

- AI text helpers and covers can use OpenAI-compatible providers (OpenAI, Together, Groq, Mistral, DeepSeek, Ollama, vLLM, Cloudflare AI Gateway and others) through the new `ai_*` settings; providers without an image-generation endpoint require a separate image provider. OpenRouter stays the default and existing `openrouter_*` settings keep working.
- AI provider errors are logged with their status and reason and shown to users as a friendly message.

## 26.497.12139

- Fixed a crash when listing selected Google Photos videos for import.

## 26.497.12134

- Added Terms of Service and a Privacy Policy in English and Brazilian Portuguese.

## 26.497.12117

- The Help page now shows only the embedded support chat.
- The VHS Family logo opens the homepage even when signed in.
