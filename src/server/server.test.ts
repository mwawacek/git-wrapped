import { EventEmitter } from 'node:events';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTempDir } from '../../test/helpers/fixture-repo.js';
import type { WrappedPayload } from '../shared/types.js';
import { openBrowser, startServer, type RunningServer } from './server.js';

const payload = { year: 2025, identities: ['a@b.c'], stats: {}, commentary: {} } as unknown as WrappedPayload;

interface Res { status: number; headers: http.IncomingHttpHeaders; body: string }

/** Raw request so paths are sent exactly as given (fetch would normalise `..`). */
function raw(url: string, path: string, opts: { method?: string; host?: string } = {}): Promise<Res> {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: u.hostname, port: u.port, path, method: opts.method ?? 'GET', headers: opts.host ? { host: opts.host } : {}, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString() }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

const running: RunningServer[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
});

async function setup(): Promise<{ server: RunningServer; webDir: string }> {
  const webDir = await makeTempDir();
  await writeFile(join(webDir, 'index.html'), '<html>index</html>');
  await mkdir(join(webDir, 'assets'));
  await writeFile(join(webDir, 'assets', 'app.js'), 'console.log(1)');
  await writeFile(join(webDir, 'assets', 'style.css'), 'a{}');
  await writeFile(join(webDir, 'assets', 'font.woff2'), 'x');
  await writeFile(join(webDir, 'assets', 'blob.xyz'), 'x');
  const server = await startServer(payload, { webDir });
  running.push(server);
  return { server, webDir };
}

describe('startServer', () => {
  it('serves the payload as uncached JSON', async () => {
    const { server } = await setup();
    const res = await raw(server.url, '/api/wrapped');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(res.body)).toEqual(payload);
  });

  it('sends no CORS headers', async () => {
    const { server } = await setup();
    const res = await raw(server.url, '/api/wrapped');
    expect(Object.keys(res.headers).filter((h) => h.startsWith('access-control-'))).toEqual([]);
  });

  it('serves index.html at / and for unknown extension-less paths', async () => {
    const { server } = await setup();
    for (const path of ['/', '/some/route', '/?x=1']) {
      const res = await raw(server.url, path);
      expect(res.status).toBe(200);
      expect(res.body).toBe('<html>index</html>');
      expect(res.headers['content-type']).toContain('text/html');
    }
  });

  it('serves assets with the right content type', async () => {
    const { server } = await setup();
    const js = await raw(server.url, '/assets/app.js');
    expect(js.headers['content-type']).toContain('text/javascript');
    expect((await raw(server.url, '/assets/style.css')).headers['content-type']).toContain('text/css');
    expect((await raw(server.url, '/assets/font.woff2')).headers['content-type']).toBe('font/woff2');
    expect((await raw(server.url, '/assets/blob.xyz')).headers['content-type']).toBe('application/octet-stream');
  });

  it('returns 404 for a missing file with an extension', async () => {
    const { server } = await setup();
    expect((await raw(server.url, '/assets/missing.js')).status).toBe(404);
  });

  it('answers HEAD without a body', async () => {
    const { server } = await setup();
    const res = await raw(server.url, '/assets/app.js', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.body).toBe('');
    expect(res.headers['content-length']).toBe('14');
  });

  it('rejects other methods with 405', async () => {
    const { server } = await setup();
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
      const res = await raw(server.url, '/api/wrapped', { method });
      expect(res.status).toBe(405);
      expect(res.headers.allow).toBe('GET, HEAD');
    }
  });

  it('never serves files outside webDir', async () => {
    const { server, webDir } = await setup();
    const outside = await makeTempDir();
    await writeFile(join(outside, 'secret.txt'), 'SECRET');
    await symlink(join(outside, 'secret.txt'), join(webDir, 'link.txt'));
    await symlink(outside, join(webDir, 'linkdir'));
    const paths = [
      '/../../etc/passwd',
      '/..%2f..%2fetc/passwd',
      '/%2e%2e/%2e%2e/etc/passwd',
      '/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
      '/..\\..\\etc\\passwd',
      '/%5c..%5csecret.txt',
      '/assets/..%2f..%2f..%2fetc/passwd',
      '/a%00.js',
      '/link.txt',
      '/linkdir/secret.txt',
    ];
    for (const path of paths) {
      const res = await raw(server.url, path);
      expect(res.status, path).toBe(404);
      expect(res.body, path).not.toContain('SECRET');
    }
  });

  it('answers malformed percent-encoding with 400', async () => {
    const { server } = await setup();
    expect((await raw(server.url, '/%E0%A4%A')).status).toBe(400);
    expect((await raw(server.url, '/%zz')).status).toBe(400);
    expect((await raw(server.url, '/')).status).toBe(200);
  });

  it('rejects foreign Host headers with 403 and accepts localhost', async () => {
    const { server } = await setup();
    const port = new URL(server.url).port;
    expect((await raw(server.url, '/api/wrapped', { host: 'evil.example' })).status).toBe(403);
    expect((await raw(server.url, '/api/wrapped', { host: `evil.example:${port}` })).status).toBe(403);
    expect((await raw(server.url, '/api/wrapped', { host: `127.0.0.1:${Number(port) + 1}` })).status).toBe(403);
    expect((await raw(server.url, '/api/wrapped', { host: `localhost:${port}` })).status).toBe(200);
    expect((await raw(server.url, '/api/wrapped', { host: `127.0.0.1:${port}` })).status).toBe(200);
  });

  it('binds to 127.0.0.1 and picks distinct ports by default', async () => {
    const { server } = await setup();
    const { server: other } = await setup();
    expect(server.url.startsWith('http://127.0.0.1:')).toBe(true);
    expect(server.url).not.toBe(other.url);
    expect((await raw(server.url, '/api/wrapped')).status).toBe(200);
  });

  it('reports the bound address as 127.0.0.1', async () => {
    const webDir = await makeTempDir();
    const net = await import('node:net');
    const probe = net.createServer();
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
    const port = (probe.address() as AddressInfo).port;
    await new Promise((r) => probe.close(r));
    const server = await startServer(payload, { webDir, port });
    running.push(server);
    expect(server.url).toBe(`http://127.0.0.1:${port}`);
  });

  it('close() resolves with an open keep-alive connection and stops serving', async () => {
    const { server } = await setup();
    const agent = new http.Agent({ keepAlive: true });
    const u = new URL(server.url);
    await new Promise<void>((resolve, reject) => {
      http.get({ host: u.hostname, port: u.port, path: '/api/wrapped', agent }, (res) => {
        res.resume();
        res.on('end', resolve);
      }).on('error', reject);
    });
    await server.close();
    agent.destroy();
    await expect(raw(server.url, '/api/wrapped')).rejects.toThrow();
  });
});

describe('openBrowser', () => {
  function fakeSpawn(outcome: 'exit0' | 'exit1' | 'error') {
    const calls: { cmd: string; args: readonly string[]; opts: Record<string, unknown> }[] = [];
    const fn = ((cmd: string, args: readonly string[], opts: Record<string, unknown>) => {
      calls.push({ cmd, args, opts });
      const child = new EventEmitter() as EventEmitter & { unref(): void };
      child.unref = () => {};
      setImmediate(() => {
        if (outcome === 'error') child.emit('error', new Error('ENOENT'));
        else child.emit('exit', outcome === 'exit0' ? 0 : 1);
      });
      return child;
    }) as never;
    return { fn, calls };
  }

  it('spawns the opener detached, without a shell, and resolves true on exit 0', async () => {
    const { fn, calls } = fakeSpawn('exit0');
    expect(await openBrowser('http://127.0.0.1:1234', fn)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args).toContain('http://127.0.0.1:1234');
    expect(calls[0]!.opts).toMatchObject({ detached: true, stdio: 'ignore' });
    expect(calls[0]!.opts.shell).toBeFalsy();
  });

  it('resolves false on non-zero exit', async () => {
    expect(await openBrowser('http://127.0.0.1:1', fakeSpawn('exit1').fn)).toBe(false);
  });

  it('resolves false on spawn error', async () => {
    expect(await openBrowser('http://127.0.0.1:1', fakeSpawn('error').fn)).toBe(false);
  });
});
