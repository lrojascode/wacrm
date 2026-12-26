import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Next.js needs its server globals before its fetch wrapper is loaded.
import 'next/dist/server/node-environment';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { workAsyncStorage } from 'next/dist/server/app-render/work-async-storage.external';
import { workUnitAsyncStorage } from 'next/dist/server/app-render/work-unit-async-storage.external';
import { createPatchedFetcher } from 'next/dist/server/lib/patch-fetch';

import { mediaStore } from './media-store';

const PATH =
  'account-11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222';

let server: Server;
let received: { headers: IncomingHttpHeaders; bytes: number }[];

beforeEach(async () => {
  received = [];
  server = createServer((request, response) => {
    let bytes = 0;
    request.on('data', (chunk: Buffer) => (bytes += chunk.length));
    request.on('end', () => {
      received.push({ headers: request.headers, bytes });
      response.end();
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const { port } = server.address() as AddressInfo;
  vi.stubEnv('MEDIA_S3_ENDPOINT', `http://127.0.0.1:${port}`);
  vi.stubEnv('MEDIA_S3_BUCKET', 'files');
  vi.stubEnv('MEDIA_S3_ACCESS_KEY_ID', 'key-id-synthetic');
  vi.stubEnv('MEDIA_S3_SECRET_ACCESS_KEY', 'secret-synthetic');
  vi.stubGlobal(
    'fetch',
    createPatchedFetcher(fetch as Parameters<typeof createPatchedFetcher>[0], {
      workAsyncStorage,
      workUnitAsyncStorage,
    })
  );
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await new Promise((resolve) => server.close(resolve));
});

it.each([1, 107_000, 5_000_000])(
  'dentro de una ruta de Next, una subida de %d bytes declara su longitud',
  async (size) => {
    const route = {
      route: '/api/cron',
      page: '/api/cron/route',
      isStaticGeneration: false,
      forceDynamic: true,
      fetchMetrics: [],
      pendingRevalidates: {},
    } as unknown as NonNullable<ReturnType<typeof workAsyncStorage.getStore>>;

    await workAsyncStorage.run(route, () =>
      mediaStore()!.put(
        PATH,
        new Blob([new Uint8Array(size)]),
        new AbortController().signal
      )
    );

    expect(received).toHaveLength(1);
    expect(received[0].bytes).toBe(size);
    expect(received[0].headers['content-length']).toBe(String(size));
    expect(received[0].headers['transfer-encoding']).toBeUndefined();
    expect(received[0].headers['content-type']).toBe(
      'application/octet-stream'
    );
  }
);
