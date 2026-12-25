import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { build } from 'vite';

const web = new URL('../web/', import.meta.url);
const HOME = 'https://example.org/idef0/';

interface Asked {
  url: string;
  cache?: string;
}

/** The service worker in a browser made of fakes: the files FILES, and `network` for fetch. */
function start(network: (url: string) => Promise<{ from: string; status: number }>) {
  const handlers = new Map<string, (event: object) => void>();
  const stores = new Map<string, Map<string, unknown>>();
  const asked: Asked[] = [];
  const timers: (() => void)[] = [];
  const url = (r: string | { url: string }) => new URL(typeof r === 'string' ? r : r.url, HOME).href;
  const fetch = (r: { url: string }, init?: { cache?: string }) => {
    asked.push({ url: url(r), cache: init?.cache });
    return network(url(r));
  };
  const open = async (name: string) => {
    const store = stores.get(name) ?? new Map<string, unknown>();
    stores.set(name, store);
    return {
      match: async (r: string | { url: string }) => store.get(url(r)),
      addAll: async (list: { url: string; cache: string }[]) => {
        for (const r of list) {
          asked.push(r);
          store.set(url(r), { from: 'copy', status: 200 });
        }
      },
    };
  };
  const self = {
    addEventListener: (type: string, handler: (event: object) => void) => handlers.set(type, handler),
    registration: { scope: HOME },
    clients: { claim: async () => {} },
  };
  const source = readFileSync(new URL('sw.js', web), 'utf8').replace("'__VERSION__'", "'new'").replace("['__FILES__']", "['./', 'assets/a-123.js', 'icon.svg']");
  runInNewContext(source, {
    self,
    fetch,
    URL,
    caches: { open, keys: async () => [...stores.keys()], delete: async (name: string) => stores.delete(name) },
    Request: class {
      url: string;
      cache: string;
      constructor(file: string, init: { cache: string }) {
        this.url = url(file);
        this.cache = init.cache;
      }
    },
    setTimeout: (resolve: (value: unknown) => void, _ms: number, value: unknown) => timers.push(() => resolve(value)),
  });
  const fire = async (type: string) => {
    let work: Promise<unknown> = Promise.resolve();
    handlers.get(type)!({ waitUntil: (p: Promise<unknown>) => (work = p) });
    await work;
  };
  /** What the worker answers, or undefined if it leaves the request to the browser. */
  const request = (path: string, mode = 'no-cors', method = 'GET') => {
    let answer: Promise<{ from: string }> | undefined;
    handlers.get('fetch')!({ request: { url: new URL(path, HOME).href, mode, method }, respondWith: (p: Promise<{ from: string }>) => (answer = p) });
    return answer;
  };
  return { fire, request, stores, asked, timers };
}

const online = async () => ({ from: 'network', status: 200 });
const offline = async () => {
  throw new TypeError('Failed to fetch');
};

describe('service worker', () => {
  it('stores every file, past the browser cache where a name does not tell the version', async () => {
    const { fire, stores, asked } = start(online);
    await fire('install');
    assert.deepEqual([...stores.get('idef-editor-new')!.keys()], [HOME, `${HOME}assets/a-123.js`, `${HOME}icon.svg`]);
    assert.deepEqual(asked.map((r) => r.cache), ['reload', 'default', 'reload']);
  });

  it('removes its own old versions, and nothing of other sites on the host', async () => {
    const { fire, stores } = start(online);
    for (const name of ['idef-editor-old', 'other-site']) stores.set(name, new Map());
    await fire('install');
    await fire('activate');
    assert.deepEqual([...stores.keys()].sort(), ['idef-editor-new', 'other-site']);
  });

  it('answers with stored files, and asks the network for others', async () => {
    const { fire, request } = start(online);
    await fire('install');
    assert.equal((await request('assets/a-123.js'))!.from, 'copy');
    assert.equal((await request('assets/b-456.js'))!.from, 'network');
  });

  it('opens the newest page, or the stored one without a working network', async () => {
    for (const [network, from] of [[online, 'network'], [offline, 'copy'], [async () => ({ from: 'network', status: 503 }), 'copy']] as const) {
      const { fire, request, asked } = start(network);
      await fire('install');
      asked.length = 0;
      assert.equal((await request('./', 'navigate'))!.from, from);
      assert.equal((await request('index.html', 'navigate'))!.from, from);
      assert.ok(asked.every((r) => r.cache === 'no-cache'));
    }
  });

  it('does not wait long for a slow network', async () => {
    const { fire, request, timers } = start(() => new Promise(() => {}));
    await fire('install');
    const answer = request('./', 'navigate')!;
    while (timers.length === 0) await new Promise((r) => setImmediate(r));
    timers[0]!();
    assert.equal((await answer).from, 'copy');
  });

  it('leaves everything else alone', () => {
    const { request } = start(online);
    assert.equal(request('./', 'navigate', 'POST'), undefined);
    assert.equal(request('/other-site/', 'navigate'), undefined);
    assert.equal(request('https://elsewhere.org/a.js'), undefined);
    assert.equal(request('missing.html', 'navigate'), undefined);
  });
});

describe('web app', () => {
  it('has a manifest whose icons exist in the sizes it says', () => {
    const manifest = JSON.parse(readFileSync(new URL('public/manifest.webmanifest', web), 'utf8')) as {
      start_url: string;
      display: string;
      icons: { src: string; sizes: string; type: string; purpose?: string }[];
    };
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, './', 'relative, as the site can be in any folder');
    const png = manifest.icons.filter((i) => i.type === 'image/png');
    for (const icon of png) {
      const file = readFileSync(new URL(`public/${icon.src}`, web));
      assert.equal(`${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`, icon.sizes, icon.src);
    }
    // What Chrome needs to offer the installation, and Android to cut the icon into a shape.
    for (const size of ['192x192', '512x512']) assert.ok(png.some((i) => i.sizes === size && !i.purpose), size);
    assert.ok(png.some((i) => i.purpose === 'maskable'));
  });

  it('is built with a service worker that knows every file', async () => {
    const out = mkdtempSync(join(tmpdir(), 'idef0-web-'));
    try {
      await build({ root: fileURLToPath(web), logLevel: 'silent', build: { outDir: out, emptyOutDir: true } });
      const worker = readFileSync(join(out, 'sw.js'), 'utf8');
      const listed = JSON.parse(/^const FILES = (.*);$/m.exec(worker)![1]!) as string[];
      const built = readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(out.length + 1).replaceAll('\\', '/'));
      assert.deepEqual(listed.map((f) => (f === './' ? 'index.html' : f)).sort(), built.filter((f) => f !== 'sw.js').sort());
      assert.match(worker, /^const VERSION = "[0-9a-f]{12}";$/m);
      for (const file of ['manifest.webmanifest', 'icon-512.png', 'apple-touch-icon.png']) assert.ok(listed.includes(file), file);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
