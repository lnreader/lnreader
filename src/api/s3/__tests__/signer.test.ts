import { createHash, createHmac } from 'node:crypto';
import {
  buildS3Target,
  EMPTY_SHA256_HEX,
  encodeRfc3986,
  NobleSha256,
  signS3Request,
} from '../signer';
import type { S3Config } from '../types';

const baseConfig: S3Config = {
  endpoint: 'https://s3.us-east-1.amazonaws.com',
  region: 'us-east-1',
  bucket: 'my-backups',
  prefix: 'LNReader/',
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  forcePathStyle: false,
};

const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

const computeReferenceSigV4 = ({
  method,
  canonicalUri,
  canonicalQuery,
  headers,
  payloadHash,
  accessKeyId,
  secretAccessKey,
  region,
  amzDate,
}: {
  method: string;
  canonicalUri: string;
  canonicalQuery: string;
  headers: Record<string, string>;
  payloadHash: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  amzDate: string;
}) => {
  const shortDate = amzDate.slice(0, 8);
  const lowerHeaders = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v.trim()]),
  );
  const signedHeaderNames = Object.keys(lowerHeaders).sort();
  const canonicalHeaders = signedHeaderNames
    .map(name => `${name}:${lowerHeaders[name]}\n`)
    .join('');
  const signedHeaders = signedHeaderNames.join(';');
  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const hashedRequest = createHash('sha256')
    .update(canonicalRequest)
    .digest('hex');
  const scope = `${shortDate}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, hashedRequest].join(
    '\n',
  );

  const kDate = createHmac('sha256', `AWS4${secretAccessKey}`)
    .update(shortDate)
    .digest();
  const kRegion = createHmac('sha256', kDate).update(region).digest();
  const kService = createHmac('sha256', kRegion).update('s3').digest();
  const kSigning = createHmac('sha256', kService)
    .update('aws4_request')
    .digest();
  const signature = createHmac('sha256', kSigning)
    .update(stringToSign)
    .digest('hex');

  return `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
};

describe('NobleSha256', () => {
  it('matches Node crypto SHA-256 across incremental updates and reset', async () => {
    const hash = new NobleSha256();
    hash.update('hello ');
    hash.update(new Uint8Array(Buffer.from('world')));
    const first = toHex(await hash.digest());
    expect(first).toBe(
      createHash('sha256').update('hello world').digest('hex'),
    );

    hash.reset();
    const empty = toHex(await hash.digest());
    expect(empty).toBe(EMPTY_SHA256_HEX);
  });

  it('matches Node crypto HMAC-SHA256 when constructed with a secret', async () => {
    const mac = new NobleSha256('super-secret');
    mac.update('payload');
    const actual = toHex(await mac.digest());
    const expected = createHmac('sha256', 'super-secret')
      .update('payload')
      .digest('hex');
    expect(actual).toBe(expected);
  });
});

describe('buildS3Target', () => {
  it('builds virtual-hosted URLs for AWS S3', () => {
    const target = buildS3Target(baseConfig, 'LNReader/my backup (1).zip');
    expect(target.hostHeader).toBe('my-backups.s3.us-east-1.amazonaws.com');
    expect(target.path).toBe('/LNReader/my%20backup%20%281%29.zip');
    expect(target.url).toBe(
      'https://my-backups.s3.us-east-1.amazonaws.com/LNReader/my%20backup%20%281%29.zip',
    );
  });

  it('builds path-style URLs preserving non-default ports for MinIO', () => {
    const target = buildS3Target(
      {
        endpoint: 'http://192.168.1.20:9000',
        bucket: 'lnreader',
        forcePathStyle: true,
      },
      'backups/test.zip',
      { 'list-type': '2', prefix: 'backups/' },
    );
    expect(target.hostHeader).toBe('192.168.1.20:9000');
    expect(target.port).toBe(9000);
    expect(target.path).toBe('/lnreader/backups/test.zip');
    expect(target.url).toBe(
      'http://192.168.1.20:9000/lnreader/backups/test.zip?list-type=2&prefix=backups%2F',
    );
  });
});

describe('signS3Request', () => {
  const fixedDate = new Date('2026-12-07T06:00:00Z');
  const expectedAmzDate = '20261207T060000Z';

  it('produces an exact SigV4 signature for GET ListObjectsV2 matching Node crypto', async () => {
    const signed = await signS3Request({
      config: { ...baseConfig, forcePathStyle: true },
      method: 'GET',
      query: { 'list-type': '2', prefix: 'LNReader/' },
      signingDate: fixedDate,
    });

    expect(signed.headers['x-amz-date']).toBe(expectedAmzDate);
    expect(signed.headers['x-amz-content-sha256']).toBe(EMPTY_SHA256_HEX);

    const expectedAuth = computeReferenceSigV4({
      method: 'GET',
      canonicalUri: '/my-backups',
      canonicalQuery: `list-type=2&prefix=${encodeRfc3986('LNReader/')}`,
      headers: {
        host: 's3.us-east-1.amazonaws.com',
        'x-amz-content-sha256': EMPTY_SHA256_HEX,
        'x-amz-date': expectedAmzDate,
      },
      payloadHash: EMPTY_SHA256_HEX,
      accessKeyId: baseConfig.accessKeyId,
      secretAccessKey: baseConfig.secretAccessKey,
      region: baseConfig.region,
      amzDate: expectedAmzDate,
    });

    expect(signed.headers.authorization).toBe(expectedAuth);
  });

  it('preserves caller-supplied payload SHA-256 and content-type on PUT', async () => {
    const payloadHash = createHash('sha256')
      .update('zip-binary-content')
      .digest('hex');

    const signed = await signS3Request({
      config: baseConfig,
      method: 'PUT',
      objectKey: 'LNReader/backup 2026.zip',
      payloadHash,
      headers: { 'content-type': 'application/zip' },
      signingDate: fixedDate,
    });

    expect(signed.headers['x-amz-content-sha256']).toBe(payloadHash);
    expect(signed.headers['content-type']).toBe('application/zip');

    const expectedAuth = computeReferenceSigV4({
      method: 'PUT',
      canonicalUri: '/LNReader/backup%202026.zip',
      canonicalQuery: '',
      headers: {
        'content-type': 'application/zip',
        host: 'my-backups.s3.us-east-1.amazonaws.com',
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': expectedAmzDate,
      },
      payloadHash,
      accessKeyId: baseConfig.accessKeyId,
      secretAccessKey: baseConfig.secretAccessKey,
      region: baseConfig.region,
      amzDate: expectedAmzDate,
    });

    expect(signed.headers.authorization).toBe(expectedAuth);
  });
});
