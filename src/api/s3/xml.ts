import { Parser } from 'htmlparser2';

export interface S3ListEntry {
  key: string;
  lastModified?: string;
  size?: number;
}

export interface S3ListObjectsV2Result {
  entries: S3ListEntry[];
  isTruncated: boolean;
  nextContinuationToken?: string;
}

export interface S3ErrorInfo {
  code?: string;
  message?: string;
}

const localTagName = (name: string): string => {
  const idx = name.lastIndexOf(':');
  return idx >= 0 ? name.slice(idx + 1) : name;
};

export const parseListObjectsV2Xml = (xml: string): S3ListObjectsV2Result => {
  const entries: S3ListEntry[] = [];
  let isTruncated = false;
  let nextContinuationToken: string | undefined;

  let inContents = false;
  let currentTag = '';
  let currentText = '';
  let currentEntry: Partial<S3ListEntry> = {};

  const parser = new Parser(
    {
      onopentag(rawName) {
        const tag = localTagName(rawName);
        if (tag === 'Contents') {
          inContents = true;
          currentEntry = {};
        } else {
          currentTag = tag;
          currentText = '';
        }
      },
      ontext(text) {
        if (currentTag) {
          currentText += text;
        }
      },
      onclosetag(rawName) {
        const tag = localTagName(rawName);
        if (tag === 'Contents') {
          if (currentEntry.key) {
            entries.push({
              key: currentEntry.key,
              lastModified: currentEntry.lastModified,
              size: currentEntry.size,
            });
          }
          inContents = false;
          currentEntry = {};
        } else if (tag === currentTag) {
          const value = currentText.trim();
          if (inContents) {
            if (tag === 'Key') {
              currentEntry.key = value;
            } else if (tag === 'LastModified') {
              currentEntry.lastModified = value || undefined;
            } else if (tag === 'Size') {
              const parsed = Number(value);
              currentEntry.size = Number.isFinite(parsed) ? parsed : undefined;
            }
          } else if (tag === 'IsTruncated') {
            isTruncated = value.toLowerCase() === 'true';
          } else if (tag === 'NextContinuationToken') {
            nextContinuationToken = value || undefined;
          }
          currentTag = '';
          currentText = '';
        }
      },
    },
    { xmlMode: true, decodeEntities: true },
  );

  parser.write(xml);
  parser.end();

  return { entries, isTruncated, nextContinuationToken };
};

export const parseS3ErrorXml = (xml: string): S3ErrorInfo => {
  let code: string | undefined;
  let message: string | undefined;
  let currentTag = '';
  let currentText = '';

  const parser = new Parser(
    {
      onopentag(rawName) {
        const tag = localTagName(rawName);
        if (tag === 'Code' || tag === 'Message') {
          currentTag = tag;
          currentText = '';
        }
      },
      ontext(text) {
        if (currentTag) {
          currentText += text;
        }
      },
      onclosetag(rawName) {
        const tag = localTagName(rawName);
        if (tag === currentTag) {
          const value = currentText.trim();
          if (tag === 'Code' && value) {
            code = value;
          } else if (tag === 'Message' && value) {
            message = value;
          }
          currentTag = '';
          currentText = '';
        }
      },
    },
    { xmlMode: true, decodeEntities: true },
  );

  parser.write(xml);
  parser.end();

  return { code, message };
};
