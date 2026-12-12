import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';

export interface RunningServer {
  url: string;
  close(): Promise<void>;
}

/** Starts the demo app on 127.0.0.1. Port 0 picks a free port. */
export function startServer(
  options: { port?: number; allowReset?: boolean } = {},
): Promise<RunningServer> {
  const { app } = createApp({ allowReset: options.allowReset ?? true });
  return new Promise((resolve) => {
    const server = serve(
      { fetch: app.fetch, port: options.port ?? 4320, hostname: '127.0.0.1' },
      (info: AddressInfo) => {
        resolve({
          url: `http://127.0.0.1:${info.port}`,
          close: () =>
            new Promise<void>((done) => {
              if ('closeAllConnections' in server) server.closeAllConnections();
              server.close(() => done());
            }),
        });
      },
    );
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.DEMO_MARKETPLACE_PORT ?? 4320);
  const allowReset = process.env.DEMO_MARKETPLACE_ALLOW_RESET !== '0';
  const { url } = await startServer({ port, allowReset });
  console.log(`demo-marketplace listening on ${url} (reset hook ${allowReset ? 'on' : 'off'})`);
}
