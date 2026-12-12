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

const LIST_ROOT_LEAF_TAGS = new Set(['IsTruncated', 'NextContinuationToken']);
const LIST_CONTENTS_LEAF_TAGS = new Set(['Key', 'LastModified', 'Size']);

export const parseS3ErrorXml = (xml: string): S3ErrorInfo => {
  let code: string | undefined;
  let message: string | undefined;
  const tagStack: string[] = [];
  let currentText = '';

  const isErrorLeaf = () => {
    const depth = tagStack.length;
    const current = tagStack[depth - 1];
    return (
      depth >= 2 &&
      tagStack[depth - 2] === 'Error' &&
      (current === 'Code' || current === 'Message')
    );
  };

  const parser = new Parser(
    {
      onopentag(rawName) {
        tagStack.push(localTagName(rawName));
        currentText = '';
      },
      ontext(text) {
        if (isErrorLeaf()) {
          currentText += text;
        }
      },
      onclosetag(rawName) {
        const tag = localTagName(rawName);
        if (isErrorLeaf() && tagStack[tagStack.length - 1] === tag) {
          const value = currentText.trim();
          if (tag === 'Code' && code === undefined && value) {
            code = value;
          } else if (tag === 'Message' && message === undefined && value) {
            message = value;
          }
        }
        if (tagStack[tagStack.length - 1] === tag) {
          tagStack.pop();
        }
        currentText = '';
      },
    },
    { xmlMode: true, decodeEntities: true },
  );

  parser.write(xml);
  parser.end();

  return { code, message };
};

export const parseListObjectsV2Xml = (xml: string): S3ListObjectsV2Result => {
  const entries: S3ListEntry[] = [];
  let isTruncated = false;
  let nextContinuationToken: string | undefined;
  let sawListBucketResult = false;

  const tagStack: string[] = [];
  let currentText = '';
  let currentEntry: Partial<S3ListEntry> = {};

  const isTrackedLeaf = () => {
    if (tagStack[0] !== 'ListBucketResult') {
      return false;
    }
    if (tagStack.length === 2) {
      return LIST_ROOT_LEAF_TAGS.has(tagStack[1]);
    }
    if (tagStack.length === 3 && tagStack[1] === 'Contents') {
      return LIST_CONTENTS_LEAF_TAGS.has(tagStack[2]);
    }
    return false;
  };

  const parser = new Parser(
    {
      onopentag(rawName) {
        const tag = localTagName(rawName);
        tagStack.push(tag);
        currentText = '';
        if (tagStack.length === 1 && tag === 'ListBucketResult') {
          sawListBucketResult = true;
        } else if (
          tagStack.length === 2 &&
          tagStack[0] === 'ListBucketResult' &&
          tag === 'Contents'
        ) {
          currentEntry = {};
        }
      },
      ontext(text) {
        if (isTrackedLeaf()) {
          currentText += text;
        }
      },
      onclosetag(rawName) {
        const tag = localTagName(rawName);
        if (
          tagStack[0] === 'ListBucketResult' &&
          tagStack[tagStack.length - 1] === tag
        ) {
          if (tagStack.length === 2) {
            if (tag === 'Contents') {
              if (currentEntry.key) {
                entries.push({
                  key: currentEntry.key,
                  lastModified: currentEntry.lastModified,
                  size: currentEntry.size,
                });
              }
              currentEntry = {};
            } else if (tag === 'IsTruncated') {
              isTruncated = currentText.trim().toLowerCase() === 'true';
            } else if (tag === 'NextContinuationToken') {
              nextContinuationToken =
                currentText.length > 0 ? currentText : undefined;
            }
          } else if (tagStack.length === 3 && tagStack[1] === 'Contents') {
            if (tag === 'Key') {
              currentEntry.key = currentText;
            } else if (tag === 'LastModified') {
              currentEntry.lastModified = currentText.trim() || undefined;
            } else if (tag === 'Size') {
              const trimmed = currentText.trim();
              if (trimmed !== '') {
                const parsed = Number(trimmed);
                currentEntry.size =
                  Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
              }
            }
          }
        }
        if (tagStack[tagStack.length - 1] === tag) {
          tagStack.pop();
        }
        currentText = '';
      },
    },
    { xmlMode: true, decodeEntities: true },
  );

  parser.write(xml);
  parser.end();

  if (!sawListBucketResult) {
    const error = parseS3ErrorXml(xml);
    if (error.code && error.message) {
      throw new Error(`S3 error: ${error.code} - ${error.message}`);
    }
    if (error.code || error.message) {
      throw new Error(`S3 error: ${error.code ?? error.message}`);
    }
    throw new Error('Invalid S3 ListObjectsV2 XML response');
  }

  return { entries, isTruncated, nextContinuationToken };
};
