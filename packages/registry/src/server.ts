import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Router } from './router.js';

/** Read and JSON-parse a request body; empty body → null, bad JSON → throws. */
async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : null;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(payload);
}

/** Wrap the pure router in a node http server. Body-parse failures return 400. */
export function startServer(router: Router, port: number): Promise<Server> {
  const server = createServer((req, res) => {
    void handle(router, req, res);
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

async function handle(router: Router, req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const body = req.method === 'GET' || req.method === 'HEAD' ? null : await readJsonBody(req);
    const result = await router.handle(req.method ?? 'GET', req.url ?? '/', body);
    send(res, result.status, result.body);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'invalid request';
    send(res, 400, { error: message });
  }
}
