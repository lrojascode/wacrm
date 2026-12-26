// ============================================================
// The private S3 store that keeps the files customers send.
//
// Server only. Retries belong to the queue, and neither the signed addresses
// nor the credentials leave this module in an error or a log.
// ============================================================

import { AwsClient } from 'aws4fetch';

import type { ByteRange } from '@/lib/media/byte-range';

const PATH = /^account-[0-9a-f-]{36}\/[0-9a-f-]{36}$/;
const DEFAULT_LIMIT_GB = 5;
const GB = 1_000_000_000;

export interface MediaStore {
  put(path: string, body: Blob, signal: AbortSignal): Promise<void>;
  /** The object or a part of it. Null when it does not exist. */
  get(
    path: string,
    range: ByteRange | null,
    signal: AbortSignal
  ): Promise<Response | null>;
  /** An object that does not exist counts as deleted. */
  delete(path: string, signal: AbortSignal): Promise<void>;
  /** Address that opens the object for 60 seconds. Never leaves this server. */
  signedUrl(path: string): Promise<string>;
}

export class MediaStoreError extends Error {
  constructor(
    readonly status: number,
    readonly code: string
  ) {
    super(`Media store answered ${status} ${code}`.trim());
    this.name = 'MediaStoreError';
  }
}

/** Null when the installation has no store configured. */
export function mediaStore(): MediaStore | null {
  const endpoint = process.env.MEDIA_S3_ENDPOINT?.trim().replace(/\/+$/, '');
  const bucket = process.env.MEDIA_S3_BUCKET?.trim();
  const accessKeyId = process.env.MEDIA_S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.MEDIA_S3_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;

  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    service: 's3',
    region: process.env.MEDIA_S3_REGION?.trim() || 'auto',
  });
  const address = (path: string) => {
    if (!PATH.test(path)) throw new Error('Invalid media path');
    return `${endpoint}/${bucket}/${path}`;
  };
  const call = async (
    url: string,
    { body, signal, ...init }: RequestInit
  ): Promise<Response> => {
    const signed = await client.sign(url, init);
    // Not the signed Request: Next.js rebuilds those from a stream, which has
    // no known length, and the store requires Content-Length.
    return fetch(signed.url, {
      method: signed.method,
      headers: signed.headers,
      body,
      signal,
      cache: 'no-store',
    });
  };

  return {
    async put(path, body, signal) {
      const response = await call(address(path), {
        method: 'PUT',
        body,
        signal,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
      if (!response.ok) throw await storeError(response);
      await response.body?.cancel();
    },

    async get(path, range, signal) {
      const response = await call(address(path), {
        signal,
        headers: range ? { Range: `bytes=${range.start}-${range.end}` } : {},
      });
      if (response.ok) return response;
      if (response.status !== 404) throw await storeError(response);
      await response.body?.cancel();
      return null;
    },

    async delete(path, signal) {
      const response = await call(address(path), { method: 'DELETE', signal });
      if (!response.ok && response.status !== 404)
        throw await storeError(response);
      await response.body?.cancel();
    },

    async signedUrl(path) {
      const request = await client.sign(`${address(path)}?X-Amz-Expires=60`, {
        aws: { signQuery: true },
      });
      return request.url;
    },
  };
}

/** The installation-wide cap. Anything but a positive number means 5 GB. */
export function mediaLimitBytes(): number {
  const gigabytes = Number(
    process.env.MEDIA_LIMIT_GB?.trim() || DEFAULT_LIMIT_GB
  );
  const valid = Number.isFinite(gigabytes) && gigabytes > 0;
  return Math.round((valid ? gigabytes : DEFAULT_LIMIT_GB) * GB);
}

/** Status and the `<Code>` of the answer; never its address or headers. */
async function storeError(response: Response): Promise<MediaStoreError> {
  let start = '';
  const reader = response.body?.getReader();
  if (reader) {
    const decoder = new TextDecoder();
    try {
      while (start.length < 2048) {
        const { done, value } = await reader.read();
        if (done) break;
        start += decoder.decode(value, { stream: true });
      }
      await reader.cancel();
    } catch {
      // The status is enough.
    }
  }
  const code =
    /<Code>([A-Za-z0-9]{1,64})<\/Code>/.exec(start.slice(0, 2048))?.[1] ?? '';
  return new MediaStoreError(response.status, code);
}
