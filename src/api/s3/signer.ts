import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { HttpRequest } from '@smithy/protocol-http';
import { SignatureV4 } from '@smithy/signature-v4';
import type { Checksum, QueryParameterBag, SourceData } from '@smithy/types';
import type { S3Config } from './types';

export const EMPTY_SHA256_HEX =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const textEncoder = new TextEncoder();

const toBytes = (data: SourceData): Uint8Array => {
  if (typeof data === 'string') {
    return textEncoder.encode(data);
  }
  if (data instanceof Uint8Array) {
    return data;
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(data);
};

export class NobleSha256 implements Checksum {
  private readonly secret?: Uint8Array;
  private hash:
    | ReturnType<typeof sha256.create>
    | ReturnType<typeof hmac.create>;

  constructor(secret?: SourceData) {
    this.secret = secret !== undefined ? toBytes(secret) : undefined;
    this.hash = this.createHash();
  }

  private createHash() {
    return this.secret !== undefined
      ? hmac.create(sha256, this.secret)
      : sha256.create();
  }

  update(data: SourceData): void {
    this.hash.update(toBytes(data));
  }

  async digest(): Promise<Uint8Array> {
    return this.hash.digest();
  }

  reset(): void {
    this.hash = this.createHash();
  }
}

export const encodeRfc3986 = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

export const encodeS3Path = (path: string): string =>
  path
    .split('/')
    .map(segment => encodeRfc3986(segment))
    .join('/');

export interface BuiltS3Target {
  protocol: string;
  hostname: string;
  port?: number;
  hostHeader: string;
  path: string;
  url: string;
}

export const buildS3Target = (
  config: Pick<S3Config, 'endpoint' | 'bucket' | 'forcePathStyle'>,
  objectKey?: string,
  query?: Record<string, string>,
): BuiltS3Target => {
  const endpointRaw = config.endpoint.trim();
  if (!endpointRaw) {
    throw new Error('S3 endpoint URL is required');
  }
  const bucket = config.bucket.trim();
  if (!bucket) {
    throw new Error('S3 bucket name is required');
  }

  const parsed = new URL(
    /^[a-z][a-z\d+\-.]*:\/\//i.test(endpointRaw)
      ? endpointRaw
      : `https://${endpointRaw}`,
  );
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('S3 endpoint URL must use http:// or https://');
  }
  const basePath = parsed.pathname.replace(/\/+$/, '');
  const cleanKey = objectKey ? objectKey.replace(/^\/+/, '') : '';

  const hostname = config.forcePathStyle
    ? parsed.hostname
    : `${bucket}.${parsed.hostname}`;
  const port = parsed.port ? Number(parsed.port) : undefined;
  const hostHeader = parsed.port ? `${hostname}:${parsed.port}` : hostname;

  let path: string;
  if (config.forcePathStyle) {
    const encodedBucket = encodeRfc3986(bucket);
    path = cleanKey
      ? `${basePath}/${encodedBucket}/${encodeS3Path(cleanKey)}`
      : `${basePath}/${encodedBucket}`;
  } else {
    path = cleanKey ? `${basePath}/${encodeS3Path(cleanKey)}` : `${basePath}/`;
  }
  if (!path.startsWith('/')) {
    path = `/${path}`;
  }

  let queryString = '';
  if (query && Object.keys(query).length > 0) {
    queryString =
      '?' +
      Object.keys(query)
        .sort()
        .map(k => `${encodeRfc3986(k)}=${encodeRfc3986(query[k])}`)
        .join('&');
  }

  const url = `${parsed.protocol}//${hostHeader}${path}${queryString}`;
  return {
    protocol: parsed.protocol,
    hostname,
    port,
    hostHeader,
    path,
    url,
  };
};

export interface SignedS3Request {
  url: string;
  headers: Record<string, string>;
}

export const signS3Request = async ({
  config,
  method,
  objectKey,
  query,
  headers: extraHeaders,
  payloadHash = EMPTY_SHA256_HEX,
  signingDate,
}: {
  config: S3Config;
  method: 'GET' | 'PUT' | 'DELETE' | 'HEAD';
  objectKey?: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  payloadHash?: string;
  signingDate?: Date;
}): Promise<SignedS3Request> => {
  const target = buildS3Target(config, objectKey, query);
  const queryBag: QueryParameterBag | undefined = query
    ? { ...query }
    : undefined;

  const request = new HttpRequest({
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port,
    method,
    path: target.path,
    query: queryBag,
    headers: {
      host: target.hostHeader,
      'x-amz-content-sha256': payloadHash,
      ...extraHeaders,
    },
  });

  const signer = new SignatureV4({
    credentials: {
      accessKeyId: config.accessKeyId.trim(),
      secretAccessKey: config.secretAccessKey,
    },
    region: config.region.trim() || 'us-east-1',
    service: 's3',
    sha256: NobleSha256,
    uriEscapePath: false,
  });

  const signed = await signer.sign(request, { signingDate });
  const signedHeaders: Record<string, string> = {};
  for (const [key, value] of Object.entries(signed.headers)) {
    if (typeof value === 'string') {
      signedHeaders[key] = value;
    }
  }

  return {
    url: target.url,
    headers: signedHeaders,
  };
};
