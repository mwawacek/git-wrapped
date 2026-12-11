import { spawn } from 'node:child_process';
import { readFile, realpath, stat } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, resolve, sep } from 'node:path';
import type { WrappedPayload } from '../shared/types.js';

export interface RunningServer {
  url: string;
  close(): Promise<void>;
}

const HOST = '127.0.0.1';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
};

function contentType(file: string): string {
  return CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
}

function isInside(root: string, path: string): boolean {
  return path === root || path.startsWith(root + sep);
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

export async function startServer(
  payload: WrappedPayload,
  opts: { webDir: string; port?: number },
): Promise<RunningServer> {
  const webRoot = await realpath(resolve(opts.webDir));
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const allowedHosts = new Set<string>();

  /** Maps a request path to a real file inside webRoot, or null if none exists or it escapes. */
  async function resolveFile(pathname: string): Promise<{ file: string | null; escaped: boolean }> {
    const candidate = resolve(join(webRoot, pathname));
    if (!isInside(webRoot, candidate)) return { file: null, escaped: true };
    let real: string;
    try {
      real = await realpath(candidate);
    } catch {
      return { file: null, escaped: false };
    }
    if (!isInside(webRoot, real)) return { file: null, escaped: true };
    return { file: (await isFile(real)) ? real : null, escaped: false };
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const send = (status: number, headers: http.OutgoingHttpHeaders, data?: Buffer): void => {
      res.writeHead(status, headers);
      res.end(req.method === 'HEAD' ? undefined : data);
    };
    const fail = (status: number, message: string): void =>
      send(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(message) }, Buffer.from(message));

    if (!req.headers.host || !allowedHosts.has(req.headers.host.toLowerCase())) return fail(403, 'Forbidden');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return fail(405, 'Method Not Allowed');
    }

    const target = req.url ?? '';
    if (!target.startsWith('/')) return fail(400, 'Bad Request');
    const rawPath = target.split(/[?#]/, 1)[0] ?? '/';
    let pathname: string;
    try {
      pathname = decodeURIComponent(rawPath);
    } catch {
      return fail(400, 'Bad Request');
    }
    if (pathname.includes('\0') || pathname.includes('\\')) return fail(404, 'Not Found');

    if (pathname === '/api/wrapped') {
      return send(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': body.length }, body);
    }

    const requested = pathname === '/' ? '/index.html' : pathname;
    let { file, escaped } = await resolveFile(requested);
    // Only extension-less unknown paths fall back to the SPA entry point.
    if (!file && !escaped && extname(requested) === '') ({ file } = await resolveFile('/index.html'));
    if (!file) return fail(404, 'Not Found');

    const data = await readFile(file);
    send(200, { 'Content-Type': contentType(file), 'Content-Length': data.length }, data);
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
    });
  });

  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, HOST, () => {
      server.off('error', reject);
      resolveListen();
    });
  });

  const { port } = server.address() as AddressInfo;
  allowedHosts.add(`${HOST}:${port}`);
  allowedHosts.add(`localhost:${port}`);

  let closing: Promise<void> | undefined;
  return {
    url: `http://${HOST}:${port}`,
    // Idempotent; also drops keep-alive connections so it resolves promptly.
    close: () =>
      (closing ??= new Promise<void>((resolveClose, reject) => {
        server.close((err) => (err ? reject(err) : resolveClose()));
        server.closeAllConnections();
      })),
  };
}

function openerCommand(url: string): { cmd: string; args: string[] } {
  switch (process.platform) {
    case 'darwin':
      return { cmd: 'open', args: [url] };
    case 'win32':
      return { cmd: 'cmd', args: ['/c', 'start', '""', url] };
    default:
      return { cmd: 'xdg-open', args: [url] };
  }
}

/** Opens `url` in the default browser. Resolves false if the opener is missing or fails. */
export function openBrowser(url: string, spawnFn: typeof spawn = spawn): Promise<boolean> {
  const { cmd, args } = openerCommand(url);
  return new Promise<boolean>((resolveOpen) => {
    try {
      const child = spawnFn(cmd, args, { detached: true, stdio: 'ignore' });
      child.once('error', () => resolveOpen(false));
      child.once('exit', (code) => resolveOpen(code === 0));
      child.unref();
    } catch {
      resolveOpen(false);
    }
  });
}
