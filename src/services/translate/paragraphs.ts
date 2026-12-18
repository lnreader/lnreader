export function translatePaidBatch(
  texts: string[],
  maxChars: number,
  maxItems: number,
  request: (batch: string[]) => Promise<string[]>,
) {
  return translateParagraphs(texts, maxChars, async parts => {
    const batches: string[][] = [];
    let current: string[] = [];
    let length = 0;
    for (const part of parts) {
      if (current.length >= maxItems || length + part.length > maxChars) {
        batches.push(current);
        current = [];
        length = 0;
      }
      current.push(part);
      length += part.length;
    }
    if (current.length) batches.push(current);
    const results = await Promise.all(
      batches.map(async batch => {
        const response = await request(batch);
        if (response.length !== batch.length) {
          throw new Error('Incomplete translation batch');
        }
        return response;
      }),
    );
    return results.flat();
  });
}

// Prefer a sentence or word break near the limit. No separator goes to a
// provider in place of source text, even for an unbroken CJK paragraph.
function splitAt(text: string, start: number, limit: number) {
  const end = start + limit;
  if (end >= text.length) return text.length;
  const floor = start + Math.floor(limit * 0.65);
  let word = 0;
  for (let at = end; at > floor; at--) {
    if (/[。！？]/.test(text[at - 1])) return at;
    if (/\s/.test(text[at])) {
      if (/[.!?؟…]/.test(text[at - 1])) return at;
      word ||= at;
    }
  }
  if (word) return word;
  return /[\uDC00-\uDFFF]/.test(text[end]) ? end - 1 : end;
}

export async function translateParagraphs(
  texts: string[],
  limit: number,
  translate: (parts: string[]) => Promise<string[]>,
) {
  const parts: string[] = [];
  const joins: string[] = [];
  const ends: number[] = [];
  for (const text of texts) {
    let start = 0;
    while (start < text.length) {
      const end = splitAt(text, start, limit);
      const part = text.slice(start, end);
      if (part.trim()) {
        joins.push(
          start && (/\s/.test(text[start - 1]) || /^\s/.test(part)) ? ' ' : '',
        );
        parts.push(part.trim());
      }
      start = end;
    }
    ends.push(parts.length);
  }
  const translated = await translate(parts);
  if (
    translated.length !== parts.length ||
    parts.some((_, i) => !translated[i]?.trim())
  ) {
    throw new Error('No complete translation returned');
  }
  let index = 0;
  return ends.map(end => {
    let result = '';
    while (index < end) {
      result += joins[index] + translated[index].trim();
      index++;
    }
    return result.trim();
  });
}
