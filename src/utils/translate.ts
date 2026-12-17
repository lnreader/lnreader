import * as cheerio from 'cheerio';
import NativeFile from '@modules/native-file';
import { NOVEL_STORAGE } from '@utils/Storages';
import type { ProviderId } from '@services/translate/types';
import { GtxProvider } from '@services/translate/providers/gtxProvider';
import { GoogleProvider } from '@services/translate/providers/googleProvider';
import { DeepLProvider } from '@services/translate/providers/deeplProvider';
import { MicrosoftProvider } from '@services/translate/providers/microsoftProvider';

export interface TranslateProviderConfig {
  providerId: ProviderId;
  apiKey?: string;
  extra?: Record<string, string>;
}

const PROVIDERS = {
  gtx: GtxProvider,
  google: GoogleProvider,
  deepl: DeepLProvider,
  microsoft: MicrosoftProvider,
};

const CACHE_DIR = `${NOVEL_STORAGE}/translation_cache`;
const SEPARATOR = '\n\n||||\n\n';
const MAX_CHUNK_LIMIT = 4800;

export class Semaphore {
  private count = 0;
  private queue: ((release: () => void) => void)[] = [];
  constructor(public max: number) {}

  setMax(max: number) {
    this.max = max;
    this.dispatch();
  }

  async lock(timeoutMs = 60_000): Promise<() => void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          // Remove from queue if still waiting
          const idx = this.queue.indexOf(releaseWrapper);
          if (idx !== -1) this.queue.splice(idx, 1);
          reject(
            new Error('Semaphore lock timed out after ' + timeoutMs + 'ms'),
          );
        }
      }, timeoutMs);

      const releaseWrapper = (release: () => void) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(release);
        } else {
          // Timed out but slot was already granted — release it immediately
          release();
        }
      };

      this.queue.push(releaseWrapper);
      this.dispatch();
    });
  }

  /** Force-releases all waiting locks — call this when a task finishes/cancels. */
  reset() {
    this.count = 0;
    this.queue = [];
  }

  private dispatch() {
    while (this.count < this.max && this.queue.length > 0) {
      const resolve = this.queue.shift();
      if (resolve) {
        this.count++;
        resolve(() => {
          this.count--;
          this.dispatch();
        });
      }
    }
  }
}
export const chapterTranslationSemaphore = new Semaphore(1);

export const getTranslationCachePath = (
  chapterId: number,
  targetLang: string,
): string => {
  return `${CACHE_DIR}/${chapterId}_${targetLang}.html`;
};

export const getCachedTranslation = async (
  chapterId: number,
  targetLang: string,
): Promise<string | null> => {
  try {
    const path = getTranslationCachePath(chapterId, targetLang);
    if (await NativeFile.exists(path)) {
      return await NativeFile.readFile(path);
    }
  } catch {}
  return null;
};

export const saveTranslationToCache = async (
  chapterId: number,
  targetLang: string,
  html: string,
): Promise<void> => {
  try {
    if (!(await NativeFile.exists(CACHE_DIR))) {
      await NativeFile.mkdir(CACHE_DIR);
    }
    const path = getTranslationCachePath(chapterId, targetLang);
    await NativeFile.writeFile(path, html);
  } catch {}
};

export const clearTranslationCache = async (): Promise<void> => {
  try {
    if (await NativeFile.exists(CACHE_DIR)) {
      await NativeFile.unlink(CACHE_DIR);
    }
  } catch {}
};

export const clearNovelTranslationCache = async (
  chapters: any[],
): Promise<void> => {
  try {
    if (!(await NativeFile.exists(CACHE_DIR))) {
      return;
    }
    const files = await NativeFile.readDir(CACHE_DIR);

    // Create a set of chapter IDs for O(1) lookup
    const chapterIdSet = new Set(chapters.map(c => c.id.toString()));

    for (const file of files) {
      // Filename format: chapterId_targetLang.html
      const parts = file.name.split('_');
      if (parts.length > 0) {
        const chapterIdStr = parts[0];
        if (chapterIdSet.has(chapterIdStr)) {
          await NativeFile.unlink(file.path);
        }
      }
    }
  } catch {}
};

export const clearChapterTranslationCache = async (
  chapterId: number,
): Promise<void> => {
  try {
    if (!(await NativeFile.exists(CACHE_DIR))) {
      return;
    }
    const files = await NativeFile.readDir(CACHE_DIR);
    const prefix = `${chapterId}_`;
    for (const file of files) {
      if (file.name.startsWith(prefix)) {
        await NativeFile.unlink(file.path);
      }
    }
  } catch {}
};

const textMemoryCache = new Map<
  string,
  { translated: string; detectedLang: string }
>();

const translateText = async (
  text: string,
  targetLang: string,
): Promise<{ translated: string; detectedLang: string }> => {
  const cacheKey = `${targetLang}:${text}`;
  const shouldCache = text.length <= 500;
  if (shouldCache && textMemoryCache.has(cacheKey)) {
    return textMemoryCache.get(cacheKey)!;
  }

  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
    },
    body: `q=${encodeURIComponent(text)}`,
  });
  if (!response.ok) {
    throw new Error(`Translation service returned status: ${response.status}`);
  }
  const data = await response.json();
  const sentences = data[0];
  const detectedLang = data[2] || '';
  if (!sentences) return { translated: '', detectedLang };

  let translated = '';
  for (let i = 0; i < sentences.length; i++) {
    const part = sentences[i]?.[0];
    if (typeof part === 'string' && part.length > 0) {
      translated += part;
    }
  }

  if (shouldCache) {
    textMemoryCache.set(cacheKey, { translated, detectedLang });
    // Keep cache size manageable
    if (textMemoryCache.size > 2000) {
      const keys = Array.from(textMemoryCache.keys());
      for (let i = 0; i < 500; i++) {
        textMemoryCache.delete(keys[i]);
      }
    }
  }

  return { translated, detectedLang };
};

const splitTranslatedResponse = (
  result: string,
  expectedCount: number,
): string[] | null => {
  const delimiters = [SEPARATOR, '\n\n||||\n\n', '\n||||\n', '||||'];
  for (const delim of delimiters) {
    const parts = result.split(delim);
    if (parts.length === expectedCount) {
      return parts;
    }
  }

  // Google Translate sometimes adds spaces between the pipes, or drops one pipe.
  // This matches ||||, | | | |, || |, etc., with optional surrounding whitespace.
  const partsRegex = result.split(/\s*(?:\|\s*){3,}\|?\s*/);
  if (partsRegex.length === expectedCount) {
    return partsRegex;
  }

  return null;
};

interface TranslationItem {
  el: any;
  text: string;
}

const hasDirectText = (el: any): boolean => {
  const children = el.children || el.childNodes;
  if (!children) return false;
  for (const child of children) {
    if (child.type === 'text' || child.nodeType === 3) {
      const text = child.data || child.nodeValue || '';
      if (text.trim().length > 0) {
        return true;
      }
    }
  }
  return false;
};

export const translateHtml = async (
  html: string,
  targetLang: string,
  providerConfig?: TranslateProviderConfig,
): Promise<string> => {
  const providerId = providerConfig?.providerId ?? 'gtx';
  const useProviderBatch = providerId !== 'gtx';

  if (!html || !targetLang) {
    return html;
  }

  if (
    html.includes('class="translated-text"') ||
    html.includes('class=\\"translated-text\\"')
  ) {
    return html;
  }

  const $ = cheerio.load(html);

  const elements = $(
    'p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th, div, span, section, article',
  ).toArray();

  const candidates: any[] = [];

  for (const el of elements) {
    const tagName = el.tagName ? el.tagName.toLowerCase() : '';
    let isCandidate = false;
    if (
      [
        'p',
        'h1',
        'h2',
        'h3',
        'h4',
        'h5',
        'h6',
        'li',
        'blockquote',
        'td',
        'th',
      ].includes(tagName)
    ) {
      isCandidate = true;
    } else if (['div', 'span', 'section', 'article'].includes(tagName)) {
      isCandidate = hasDirectText(el);
    }
    if (isCandidate) {
      const text = $(el).text().trim();
      if (text.length > 0) {
        candidates.push(el);
      }
    }
  }

  const candidateSet = new Set(candidates);
  const topCandidates: any[] = [];
  for (const el of candidates) {
    let parent = el.parent;
    let hasCandidateAncestor = false;
    while (parent) {
      if (candidateSet.has(parent)) {
        hasCandidateAncestor = true;
        break;
      }
      parent = parent.parent;
    }
    if (!hasCandidateAncestor) {
      topCandidates.push(el);
    }
  }

  const items: TranslationItem[] = [];
  for (const el of topCandidates) {
    items.push({ el, text: $(el).text().trim() });
  }

  // Fallback: if no structured elements found, extract text from body and create paragraphs
  if (items.length === 0) {
    const bodyText = $('body').text().trim();

    if (bodyText.length === 0) {
      return html;
    }

    // Split body text into paragraphs by newlines
    const paragraphs = bodyText
      .split(/\n+/)
      .map(p => p.trim())
      .filter(p => p.length > 0);

    if (paragraphs.length === 0) {
      return html;
    }

    // Translate paragraphs directly
    const translatedParagraphs: { idx: number; html: string }[] = [];

    // --- Provider-based batch for fallback paragraphs ---
    if (useProviderBatch) {
      const provider = PROVIDERS[providerId];
      try {
        const translated = await provider.translateBatch(
          paragraphs,
          targetLang,
          providerConfig?.apiKey,
          providerConfig?.extra,
        );
        for (let i = 0; i < paragraphs.length; i++) {
          const original = paragraphs[i];
          const trans = translated[i]?.trim() || '';

          translatedParagraphs.push({
            idx: i * 2,
            html: `<p class="original-text">${original}</p>`,
          });
          if (trans) {
            translatedParagraphs.push({
              idx: i * 2 + 1,
              html: `<p class="translated-text" dir="auto">${trans}</p>`,
            });
          }
        }
      } catch {
        for (let i = 0; i < paragraphs.length; i++) {
          translatedParagraphs.push({
            idx: i,
            html: `<p>${paragraphs[i]}</p>`,
          });
        }
      }
      translatedParagraphs.sort((a, b) => a.idx - b.idx);
      return translatedParagraphs.map(p => p.html).join('\n');
    }

    // Group paragraphs into chunks by character limit
    const paraChunks: { startIdx: number; batch: string[] }[] = [];
    let currentBatch: string[] = [];
    let currentLen = 0;
    let startIdx = 0;

    for (let i = 0; i < paragraphs.length; i++) {
      const pLen = paragraphs[i].length + SEPARATOR.length;
      if (currentLen + pLen > MAX_CHUNK_LIMIT && currentBatch.length > 0) {
        paraChunks.push({ startIdx, batch: currentBatch });
        startIdx = i;
        currentBatch = [];
        currentLen = 0;
      }
      currentBatch.push(paragraphs[i]);
      currentLen += pLen;
    }
    if (currentBatch.length > 0) {
      paraChunks.push({ startIdx, batch: currentBatch });
    }

    for (let i = 0; i < paraChunks.length; i++) {
      const chunk = paraChunks[i];
      const { startIdx: sIdx, batch } = chunk;
      const combined = batch.join(SEPARATOR);

      try {
        if (i > 0) {
          await new Promise(resolve => setTimeout(resolve, 500));
        }

        const { translated, detectedLang } = await translateText(
          combined,
          targetLang,
        );

        if (
          detectedLang &&
          detectedLang.split('-')[0] === targetLang.split('-')[0]
        ) {
          throw new Error('same_language');
        }

        const parts = splitTranslatedResponse(translated, batch.length);

        if (parts && parts.length === batch.length) {
          for (let j = 0; j < batch.length; j++) {
            const original = batch[j];
            const trans = parts[j].trim();

            translatedParagraphs.push({
              idx: (sIdx + j) * 2,
              html: `<p class="original-text">${original}</p>`,
            });
            if (trans) {
              translatedParagraphs.push({
                idx: (sIdx + j) * 2 + 1,
                html: `<p class="translated-text" dir="auto">${trans}</p>`,
              });
            }
          }
        } else {
          for (let j = 0; j < batch.length; j++) {
            const original = batch[j];
            try {
              const { translated: singleTrans, detectedLang: singleLang } =
                await translateText(original, targetLang);

              translatedParagraphs.push({
                idx: (sIdx + j) * 2,
                html: `<p class="original-text">${original}</p>`,
              });

              if (
                !singleLang ||
                singleLang.split('-')[0] !== targetLang.split('-')[0]
              ) {
                if (singleTrans.trim()) {
                  translatedParagraphs.push({
                    idx: (sIdx + j) * 2 + 1,
                    html: `<p class="translated-text" dir="auto">${singleTrans.trim()}</p>`,
                  });
                }
              }
            } catch {
              translatedParagraphs.push({
                idx: (sIdx + j) * 2,
                html: `<p class="original-text">${original}</p>`,
              });
            }
          }
        }
      } catch {
        for (let j = 0; j < batch.length; j++) {
          translatedParagraphs.push({
            idx: (sIdx + j) * 2,
            html: `<p class="original-text">${batch[j]}</p>`,
          });
        }
      }
    }

    // Sort by index to maintain order
    translatedParagraphs.sort((a, b) => a.idx - b.idx);

    return translatedParagraphs.map(p => p.html).join('\n');
  }

  // --- Provider-based batch translation (non-GTX) ---
  if (useProviderBatch) {
    const provider = PROVIDERS[providerId];
    const allTexts = items.map(item => item.text);

    try {
      const translated = await provider.translateBatch(
        allTexts,
        targetLang,
        providerConfig?.apiKey,
        providerConfig?.extra,
      );

      for (let i = 0; i < items.length; i++) {
        const translatedText = translated[i]?.trim() || '';
        if (translatedText) {
          applyTranslation($, items[i].el, translatedText, targetLang);
        }
      }
    } catch {
      // On failure, return original HTML rather than crashing
    }

    return $.html();
  }

  // --- GTX chunk-by-chunk translation (default) ---
  const chunks: TranslationItem[][] = [];
  let currentChunk: TranslationItem[] = [];
  let currentLength = 0;

  for (const item of items) {
    const itemLen = item.text.length + SEPARATOR.length;
    if (currentLength + itemLen > MAX_CHUNK_LIMIT && currentChunk.length > 0) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentLength = 0;
    }
    currentChunk.push(item);
    currentLength += itemLen;
  }
  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  // Process chunks with controlled concurrency (e.g., 3 at a time)
  // to prevent HTTP 429 Rate Limiting while improving speed.
  const processChunk = async (chunk: TranslationItem[], chunkIndex: number) => {
    // delay starting of concurrent chunks slightly to spread out initial requests
    if (chunkIndex > 0) {
      await new Promise(resolve => setTimeout(resolve, (chunkIndex % 3) * 300));
    }
    const combinedText = chunk.map(item => item.text).join(SEPARATOR);
    let translatedCombined = '';
    let success = false;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { translated, detectedLang } = await translateText(
          combinedText,
          targetLang,
        );

        if (
          detectedLang &&
          detectedLang.split('-')[0] === targetLang.split('-')[0]
        ) {
          throw new Error('same_language');
        }

        translatedCombined = translated;
        if (translatedCombined.trim().length > 0) {
          success = true;
          break;
        }
      } catch {
        if (attempt < 2) {
          await new Promise(resolve =>
            setTimeout(resolve, (attempt + 1) * 1500),
          );
        }
      }
    }

    let parts: string[] | null = null;
    if (success) {
      parts = splitTranslatedResponse(translatedCombined, chunk.length);
    }

    if (parts && parts.length === chunk.length) {
      for (let i = 0; i < chunk.length; i++) {
        const item = chunk[i];
        const translationText = parts[i].trim();
        applyTranslation($, item.el, translationText, targetLang);
      }
    } else {
      for (const item of chunk) {
        try {
          const { translated, detectedLang } = await translateText(
            item.text,
            targetLang,
          );

          if (
            detectedLang &&
            detectedLang.split('-')[0] === targetLang.split('-')[0]
          ) {
            continue;
          }

          applyTranslation($, item.el, translated.trim(), targetLang);
        } catch {}
      }
    }
  };

  const CONCURRENCY_LIMIT = 3;
  for (let i = 0; i < chunks.length; i += CONCURRENCY_LIMIT) {
    const batch = chunks.slice(i, i + CONCURRENCY_LIMIT);
    await Promise.all(batch.map((chunk, idx) => processChunk(chunk, i + idx)));

    // Add a randomized pacing delay (Jitter) between chunk batches
    // to mimic human behavior and prevent IP rate limits (HTTP 429)
    if (providerId === 'gtx' && i + CONCURRENCY_LIMIT < chunks.length) {
      const jitter = Math.floor(Math.random() * 1500) + 500; // 500ms to 2000ms
      await new Promise(resolve => setTimeout(resolve, jitter));
    }
  }

  return $.html();
};

const applyTranslation = (
  $: any,
  el: any,
  translatedText: string,
  _targetLang: string,
): void => {
  if (!translatedText) return;

  $(el).addClass('original-text');

  const tagName = el.tagName ? el.tagName.toLowerCase() : 'p';
  let wrapperTag = 'p';
  if (tagName.startsWith('h')) {
    wrapperTag = tagName === 'h1' ? 'h2' : tagName;
  } else if (tagName === 'span') {
    wrapperTag = 'span';
  } else if (tagName === 'li') {
    wrapperTag = 'li';
  } else if (
    tagName === 'div' ||
    tagName === 'section' ||
    tagName === 'article'
  ) {
    wrapperTag = 'div';
  }

  const translatedHtml = `<${wrapperTag} dir="auto" class="translated-text">${translatedText}</${wrapperTag}>`;
  $(el).after(translatedHtml);
};
