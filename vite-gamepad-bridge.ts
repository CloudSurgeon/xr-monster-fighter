import type { Plugin, PreviewServer, ViteDevServer } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';

const STALE_TIMEOUT_MS = 3000;
const MAX_BODY_BYTES = 16 * 1024;
const KEEPALIVE_INTERVAL_MS = 15000;

export function gamepadBridgePlugin(): Plugin {
  const attachMiddleware = (server: ViteDevServer | PreviewServer) => {
    const clients = new Set<ServerResponse>();
    let lastPayloadJson: string | null = null;
    let lastPayloadAt = 0;
    let packetCount = 0;
    let lastSource = 'none';
    let lastDeviceName = '';

    const keepaliveTimer = setInterval(() => {
      for (const res of clients) {
        if (res.writableEnded || res.destroyed) {
          clients.delete(res);
          continue;
        }
        try {
          res.write(': ping\n\n');
        } catch {
          clients.delete(res);
        }
      }
    }, KEEPALIVE_INTERVAL_MS);
    keepaliveTimer.unref?.();

    server.httpServer?.on('close', () => {
      clearInterval(keepaliveTimer);
      for (const res of clients) {
        try {
          res.end();
        } catch {
          // Ignore close errors
        }
      }
      clients.clear();
    });

    server.middlewares.use((req: IncomingMessage, res: ServerResponse, next) => {
      const rawUrl = req.url ?? '';
      const pathname = rawUrl.split('?')[0];

      if (pathname === '/api/gamepad/stream' && req.method === 'GET') {
        const headers: Record<string, string> = {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
        };
        // CRITICAL: Connection header is forbidden on HTTP/2 (ERR_HTTP2_INVALID_CONNECTION_HEADERS with basicSsl)
        if ((req.httpVersionMajor ?? 1) < 2) {
          headers['Connection'] = 'keep-alive';
        }
        res.writeHead(200, headers);
        res.socket?.setNoDelay?.(true);
        res.flushHeaders?.();

        res.write(': connected\n\n');
        if (lastPayloadJson && Date.now() - lastPayloadAt < STALE_TIMEOUT_MS) {
          res.write(`data: ${lastPayloadJson}\n\n`);
        }

        clients.add(res);
        const cleanup = () => {
          clients.delete(res);
        };
        req.on('close', cleanup);
        res.on('close', cleanup);
        return;
      }

      if (pathname === '/api/gamepad/push' && req.method === 'POST') {
        let byteCount = 0;
        const chunks: Buffer[] = [];
        let aborted = false;

        req.on('data', (chunk: Buffer | string) => {
          if (aborted) return;
          const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
          byteCount += buf.byteLength;
          if (byteCount > MAX_BODY_BYTES) {
            aborted = true;
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Payload too large' }));
            return;
          }
          chunks.push(buf);
        });

        req.on('end', () => {
          if (aborted) return;
          const trimmed = Buffer.concat(chunks).toString('utf8').trim();
          let parsed: unknown;
          try {
            parsed = JSON.parse(trimmed);
          } catch {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
            return;
          }

          if (
            !parsed ||
            typeof parsed !== 'object' ||
            typeof (parsed as { source?: unknown }).source !== 'string' ||
            typeof (parsed as { leftStick?: unknown }).leftStick !== 'object' ||
            (parsed as { leftStick?: unknown }).leftStick === null
          ) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Missing source or leftStick' }));
            return;
          }

          const record = parsed as { source: string; deviceName?: unknown };
          lastPayloadJson = trimmed;
          lastPayloadAt = Date.now();
          packetCount += 1;
          lastSource = record.source;
          lastDeviceName = typeof record.deviceName === 'string' ? record.deviceName : '';

          const frame = `data: ${trimmed}\n\n`;
          for (const client of clients) {
            if (client.writableEnded || client.destroyed) {
              clients.delete(client);
              continue;
            }
            try {
              client.write(frame);
            } catch {
              clients.delete(client);
            }
          }

          res.writeHead(204);
          res.end();
        });

        req.on('error', () => {
          if (!res.writableEnded) {
            res.writeHead(400);
            res.end();
          }
        });
        return;
      }

      if (pathname === '/api/gamepad/status' && req.method === 'GET') {
        const body = JSON.stringify({
          ok: true,
          streamClients: clients.size,
          active: Date.now() - lastPayloadAt < STALE_TIMEOUT_MS,
          source: lastSource,
          deviceName: lastDeviceName,
          packetCount,
        });
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(body);
        return;
      }

      next();
    });
  };

  return {
    name: 'aura-gamepad-bridge',
    configureServer: attachMiddleware,
    configurePreviewServer: attachMiddleware,
  };
}
