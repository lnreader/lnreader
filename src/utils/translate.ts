import * as cheerio from 'cheerio';
import NativeFile from '@modules/native-file';
import { NOVEL_STORAGE } from '@utils/Storages';
import type {
  ProviderId,
  TranslationRequestOptions,
} from '@services/translate/types';
import { GtxProvider } from '@services/translate/providers/gtxProvider';
import { GoogleProvider } from '@services/translate/providers/googleProvider';
import { DeepLProvider } from '@services/translate/providers/deeplProvider';
import { MicrosoftProvider } from '@services/translate/providers/microsoftProvider';

export interface TranslateProviderConfig extends TranslationRequestOptions {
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
let writeId = 0;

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
  if (!(await NativeFile.exists(CACHE_DIR))) {
    await NativeFile.mkdir(CACHE_DIR);
  }
  // Readers must never open a partially written chapter if a write is interrupted.
  const path = getTranslationCachePath(chapterId, targetLang);
  const temporary = `${path}.${Date.now()}-${++writeId}.part`;
  try {
    await NativeFile.writeFile(temporary, html);
    await NativeFile.moveFile(temporary, path);
  } catch (error) {
    try {
      await NativeFile.unlink(temporary);
    } catch {
      // Preserve the original write error even when the temporary file is gone.
    }
    throw error;
  }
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

  if (!html.trim() || !targetLang.trim()) {
    throw new Error('Missing chapter text or target language');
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

  const texts = items.length
    ? items.map(item => item.text)
    : $('body')
        .text()
        .split(/\n+/)
        .map(p => p.trim())
        .filter(Boolean);
  if (!texts.length) throw new Error('No translatable chapter text');

  const translated = await PROVIDERS[providerId].translateBatch(
    texts,
    targetLang,
    providerConfig?.apiKey,
    providerConfig?.extra,
    providerConfig,
  );
  if (
    translated.length !== texts.length ||
    texts.some((_, i) => !translated[i]?.trim()) ||
    translated.every((part, i) => part.trim() === texts[i])
  ) {
    throw new Error('No complete translation returned');
  }

  if (!items.length) {
    return texts
      .map((original, i) => {
        const source = $('<p class="original-text"></p>').text(original);
        const target = $('<p class="translated-text" dir="auto"></p>').text(
          translated[i].trim(),
        );
        return $.html(source) + '\n' + $.html(target);
      })
      .join('\n');
  }
  for (let i = 0; i < items.length; i++) {
    applyTranslation($, items[i].el, translated[i].trim(), targetLang);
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

  const translatedHtml = `<${wrapperTag} dir="auto" class="translated-text"></${wrapperTag}>`;
  $(el).after($(translatedHtml).text(translatedText));
};
