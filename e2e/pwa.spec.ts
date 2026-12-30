import { test, expect } from '@playwright/test';

// The files of the installed app open without a login (ADR-015), and nothing opens beside them.
// `request` sends no cookies: it does not use the session that smoke.spec.ts saves.
test.describe('files of the installed app, without a login', () => {
  test('/manifest.webmanifest names an installable app, and its icons load', async ({ request }) => {
    const res = await request.get('/manifest.webmanifest', { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    const manifest = await res.json();
    expect(manifest).toMatchObject({ name: 'NFM Dashboard', start_url: '/', display: 'standalone' });
    expect(manifest.icons).toHaveLength(3);
    for (const { src } of manifest.icons as { src: string }[]) {
      const icon = await request.get(src, { maxRedirects: 0 });
      expect(icon.status(), src).toBe(200);
      expect(icon.headers()['content-type'], src).toBe('image/png');
    }
  });

  test('/sw.js is a script that browsers ask for again each time', async ({ request }) => {
    const res = await request.get('/sw.js', { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('javascript');
    expect(res.headers()['cache-control']).toBe('no-cache');
  });

  test('/offline.html is the notice, not the login page', async ({ request }) => {
    const res = await request.get('/offline.html', { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(await res.text()).toContain('Cannot connect to the dashboard');
  });

  test('a page and an API stay closed', async ({ request }) => {
    test.skip(process.env.E2E_AUTH_DISABLED === '1', 'the deployment runs without a login');
    const page = await request.get('/', { maxRedirects: 0 });
    expect(page.status()).toBe(302);
    expect(page.headers().location).toMatch(/\/login$/);
    expect((await request.get('/api/flows', { maxRedirects: 0 })).status()).toBe(401);
  });
});
