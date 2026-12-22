import sanitizeHtml from 'sanitize-html';

export function translationAttributes(language: string) {
  const lang = language.replace(/_/g, '-');
  return {
    lang,
    dir: /^(ar|fa|he|iw|ur|ps|sd|ug|yi)(-|$)/i.test(lang) ? 'rtl' : 'ltr',
  };
}

/** Built once: rebuilding it per chapter allocates the whole tag list again. */
const sanitizeOptions = {
  nonBooleanAttributes: sanitizeHtml.defaults.nonBooleanAttributes.filter(
    attr => attr !== 'hidden',
  ),
  allowedTags: sanitizeHtml.defaults.allowedTags.concat([
    'html',
    'head',
    'body',
    'link',
    'style',
    'meta',
    'del',
    'ins',
    'img',
    'audio',
    'video',
    'source',
    'object',
    'svg',
    'math',
    'title',
    'details',
    'summary',
    'ref',
  ]),
  allowedAttributes: {
    '*': [
      'data-*',
      'class',
      'hidden',
      'aria-hidden',
      'id',
      'lang',
      'dir',
      'title',
      'epub:type',
      'role',
      'aria-label',
      'aria-labelledby',
      'aria-describedby',
    ],
    a: ['href', 'name', 'target'],
    img: ['src', 'srcset', 'alt', 'width', 'height', 'loading'],
    ol: ['reversed', 'start', 'type'],
    ul: ['type'],
    li: ['value'],
    p: ['align'],
    ref: ['href'],
    blockquote: ['cite'],
    table: ['border', 'cellpadding', 'cellspacing', 'width', 'summary'],
    td: ['colspan', 'rowspan', 'align', 'valign'],
    th: ['colspan', 'rowspan', 'align', 'valign', 'scope'],
    audio: ['src', 'controls'],
    video: ['src', 'controls', 'width', 'height'],
    source: ['src', 'type', 'srcset'],
    svg: ['width', 'height', 'viewBox', 'xmlns'],
    q: ['cite'],
    time: ['datetime'],
    del: ['cite', 'datetime'],
    ins: ['cite', 'datetime'],
    link: ['rel', 'type', 'href', 'media'],
    meta: ['charset', 'name', 'content', 'http-equiv'],
  },
  allowedSchemes: ['data', 'http', 'https', 'file'],
};

// A translation is a fragment inside the reader or EPUB document. Cached
// plugin markup must not supply a second stylesheet, refresh or document head.
const translationOptions: sanitizeHtml.IOptions = {
  ...sanitizeOptions,
  allowedTags: sanitizeOptions.allowedTags.filter(
    tag => !['link', 'meta', 'object', 'style', 'title', 'head'].includes(tag),
  ),
  nonTextTags: [
    'head',
    'style',
    'script',
    'textarea',
    'option',
    'object',
    'title',
  ],
  allowedSchemes: ['http', 'https', 'file'],
  allowedSchemesByTag: { img: ['http', 'https', 'file', 'data'] },
  exclusiveFilter: frame => 'hidden' in frame.attribs,
};

export const sanitizeTranslationHtml = (html: string) =>
  sanitizeHtml(html, translationOptions);

// Source classes must not hide original text when reader layout rules apply.
const sourceOptions: sanitizeHtml.IOptions = {
  ...sanitizeOptions,
  transformTags: {
    '*': (tagName, attribs) => {
      if (attribs.class) {
        attribs.class = attribs.class
          .split(/\s+/)
          .filter(
            name => name !== 'original-text' && name !== 'translated-text',
          )
          .join(' ');
        if (!attribs.class) delete attribs.class;
      }
      return { tagName, attribs };
    },
  },
};

export const sanitizeOriginalHtml = (html: string, localBook = false) =>
  sanitizeHtml(
    html,
    localBook || !/(original|translated)-text/.test(html)
      ? sanitizeOptions
      : sourceOptions,
  );
