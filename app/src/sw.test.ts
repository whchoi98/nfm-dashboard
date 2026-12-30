// @vitest-environment node
// Runs the real public/sw.js in a fake ServiceWorkerGlobalScope.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PUBLIC = join(__dirname, '..', 'public');
const source = readFileSync(join(PUBLIC, 'sw.js'), 'utf8');
const offlineHtml = readFileSync(join(PUBLIC, 'offline.html'), 'utf8');
const ORIGIN = 'https://app.example';

type Handler = (event: Record<string, unknown>) => void;
interface FakeRequest { url: string; mode: string; method: string }

const keyOf = (request: string | { url: string }) =>
  new URL(typeof request === 'string' ? request : request.url, ORIGIN).pathname;

/** Cache Storage that remembers every write, whichever method made it. */
function fakeCaches(fetcher: (request: string) => Promise<Response>) {
  const stores = new Map<string, Map<string, Response>>();
  const writes: string[] = [];
  const open = async (name: string) => {
    const store = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, store);
    const put = async (request: string | { url: string }, response: Response) => {
      writes.push(keyOf(request));
      store.set(keyOf(request), response);
    };
    const add = async (request: string) => put(request, await fetcher(request));
    return {
      put, add,
      addAll: async (requests: string[]) => { await Promise.all(requests.map(add)); },
      match: async (request: string | { url: string }) => store.get(keyOf(request))?.clone(),
    };
  };
  return {
    stores, writes, open,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (request: string | { url: string }) => {
      for (const store of stores.values()) {
        const hit = store.get(keyOf(request));
        if (hit) return hit.clone();
      }
      return undefined;
    },
  };
}

function startWorker() {
  const handlers: Record<string, Handler> = {};
  const network = vi.fn<(request: unknown) => Promise<Response>>(async () => new Response(offlineHtml));
  const caches = fakeCaches((request) => network(request));
  const scope: Record<string, unknown> = {
    addEventListener: (type: string, handler: Handler) => { handlers[type] = handler; },
    skipWaiting: vi.fn(async () => {}),
    clients: { claim: vi.fn(async () => {}) },
    location: new URL('/sw.js', ORIGIN),
    fetch: network,
    // A worker resolves relative addresses against its own; Node has no such base.
    Request: class extends Request {
      constructor(input: string, init?: RequestInit) { super(new URL(input, ORIGIN), init); }
    },
    Response, URL, caches, console,
  };
  scope.self = scope;
  runInContext(source, createContext(scope), { filename: 'sw.js' });

  const lifecycle = async (type: 'install' | 'activate') => {
    const work: Promise<unknown>[] = [];
    handlers[type]({ waitUntil: (p: Promise<unknown>) => work.push(p) });
    await Promise.all(work);
  };
  /** The answer of the worker, or null when it leaves the request to the browser. */
  const request = (path: string, mode = 'navigate', method = 'GET') => {
    let answer: Promise<Response> | null = null;
    const req: FakeRequest = { url: new URL(path, ORIGIN).href, mode, method };
    handlers.fetch({ request: req, respondWith: (r: Promise<Response>) => { answer = Promise.resolve(r); } });
    return answer as Promise<Response> | null;
  };
  return { scope, network, caches, lifecycle, request };
}

let worker: ReturnType<typeof startWorker>;
beforeEach(() => { worker = startWorker(); });

describe('installation', () => {
  it('stores the offline page and nothing else, and takes over at once', async () => {
    await worker.lifecycle('install');
    expect(worker.caches.writes).toEqual(['/offline.html']);
    expect(worker.network).toHaveBeenCalledTimes(1);
    expect(worker.scope.skipWaiting).toHaveBeenCalled();
  });

  it('fetches it without cookies, past the HTTP cache, and accepts no redirect', async () => {
    await worker.lifecycle('install');
    const asked = worker.network.mock.calls[0][0] as Request;
    expect(new URL(asked.url).pathname).toBe('/offline.html');
    expect([asked.credentials, asked.cache, asked.redirect]).toEqual(['omit', 'reload', 'error']);
  });

  it.each([403, 404, 502])('fails and stores nothing when the page answers %i', async (status) => {
    worker.network.mockResolvedValue(new Response('error', { status }));
    await expect(worker.lifecycle('install')).rejects.toThrow();
    expect(worker.caches.writes).toEqual([]);
    expect(worker.scope.skipWaiting).not.toHaveBeenCalled();
  });

  it('names its cache after the content of the page, so that a changed page is fetched again', async () => {
    await worker.lifecycle('install');
    const hash = createHash('sha256').update(offlineHtml).digest('hex').slice(0, 8);
    expect([...worker.caches.stores.keys()], 'write this name into public/sw.js').toEqual([`nfm-offline-${hash}`]);
  });
});

describe('activation', () => {
  it('removes the old caches of this app only and controls the open pages', async () => {
    await worker.caches.open('nfm-offline-old');
    await worker.caches.open('another-app-v1');
    await worker.lifecycle('install');
    const current = (await worker.caches.keys()).find((name) => !['nfm-offline-old', 'another-app-v1'].includes(name));
    await worker.lifecycle('activate');
    expect(await worker.caches.keys()).toEqual(['another-app-v1', current]);
    expect((worker.scope.clients as { claim: unknown }).claim).toHaveBeenCalled();
  });
});

describe('page navigation', () => {
  beforeEach(() => worker.lifecycle('install'));

  it('shows the offline page when the network fails', async () => {
    worker.network.mockRejectedValue(new TypeError('Failed to fetch'));
    const answer = await worker.request('/cost?range=24h')!;
    expect(await answer.text()).toBe(offlineHtml);
  });

  it.each([200, 302, 401, 403, 404, 500, 502, 504])('passes an answer %i through unchanged', async (status) => {
    const original = new Response(status === 302 ? null : 'as it is', { status });
    worker.network.mockResolvedValue(original);
    expect(await worker.request('/network')).toBe(original);
  });

  it('sends the request of the browser as it came', async () => {
    worker.network.mockClear();
    await worker.request('/flows?ns=a');
    expect(worker.network.mock.calls).toEqual([[expect.objectContaining({ url: `${ORIGIN}/flows?ns=a`, mode: 'navigate' })]]);
  });

  it('leaves the error to the browser when the offline page is gone', async () => {
    worker.caches.stores.clear();
    const failure = new TypeError('Failed to fetch');
    worker.network.mockRejectedValue(failure);
    await expect(worker.request('/')).rejects.toBe(failure);
  });
});

describe('everything else', () => {
  beforeEach(async () => {
    await worker.lifecycle('install');
    worker.network.mockClear();
  });

  it.each([
    ['/api/flows', 'cors'], ['/api/ai', 'same-origin'],
    ['/api/auth/login', 'navigate'], ['/api/auth/callback?code=x', 'navigate'],
    ['/cost?_rsc=1', 'cors'], ['/_next/static/chunks/a.js', 'no-cors'],
    ['/icons/192.png', 'no-cors'], ['/manifest.webmanifest', 'cors'],
  ])('leaves %s (%s) to the browser', (path, mode) => {
    expect(worker.request(path, mode)).toBeNull();
    expect(worker.network).not.toHaveBeenCalled();
  });
});

it('never stores anything but the offline page', async () => {
  await worker.lifecycle('install');
  await worker.lifecycle('activate');
  worker.network.mockImplementation(async () => new Response('page with data'));
  for (const path of ['/', '/flows', '/login']) await worker.request(path);
  worker.network.mockRejectedValue(new TypeError('Failed to fetch'));
  for (const path of ['/', '/flows']) await worker.request(path);
  worker.request('/api/flows', 'cors');
  expect(worker.caches.writes).toEqual(['/offline.html']);
});
