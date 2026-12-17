# Translation service

Chapter translation for the reader. Nothing in the UI uses it yet.

- `providers/`: Google Translate Enhanced (batched) and Simple (one text per request), both keyless and unofficial; LibreTranslate; OpenAI-compatible servers.
- `engine.ts`: batching, pacing, retries, batch splitting and provider fallback.
- `html.ts`: finds the visible text of a chapter and puts translations back, leaving markup, URLs, images, scripts and styles untouched.
- `cache.ts`: saves translations in `Translations/<novelId>/<chapterId>.<lang>.json`, separate from the chapter files.
- `chapterTranslator.ts`: ties the above together for one chapter.

The Google endpoints are not an official API. Google can change or block them, so keep another provider available.
