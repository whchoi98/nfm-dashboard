import { test, expect, type Page } from '@playwright/test';
import * as path from 'node:path';

// Auth session captured by spec 1, reused by the later specs (gitignored).
const authFile = path.join(__dirname, '.auth.json');

// Explicit flag from scripts/smoke.sh (mirrors the deployed `authDisabled` CDK
// context). Deliberately NOT auto-detected from the landing URL: if auth should
// be ON but the middleware breaks, auto-detection would pass a broken deploy.
const authDisabled = process.env.E2E_AUTH_DISABLED === '1';

// Cognito credentials are only required when the login flow is exercised.
const required = authDisabled
  ? (['APP_URL'] as const)
  : (['APP_URL', 'E2E_EMAIL', 'E2E_PASSWORD'] as const);
for (const name of required) {
  if (!process.env[name]) throw new Error(`${name} is not set — run via scripts/smoke.sh`);
}

// Scoped to <main>: while the server's HTML is still streaming in, a hidden copy
// of the page can sit outside it.
const inMain = (page: Page, testId: string) => page.getByRole('main').getByTestId(testId);
const kpi = (page: Page) => inMain(page, 'kpi-dataTransferred');

// A control of the filter row by its label: the cluster is only there from two clusters on.
const FILTER_LABELS = { range: /^(기간|Time range)/, namespace: /^(네임스페이스|Namespace)/ };
const filterSelect = (page: Page, name: keyof typeof FILTER_LABELS) =>
  inMain(page, 'filter-bar').getByLabel(FILTER_LABELS[name]);

// The system map: a service of the drawing, and the next answer of an API.
const mapNode = (page: Page, id: string) => page.getByRole('main').locator(`[data-node="${id}"]`);
const answerOf = (page: Page, path: string) =>
  page.waitForResponse((res) => new URL(res.url()).pathname === path, { timeout: 30_000 });

// Serial: the login spec must succeed first (it writes the storageState);
// on its failure the dependent specs are skipped instead of failing noisily.
test.describe.serial('NFM Dashboard smoke', () => {
  test('login (auth on) / direct entry (auth off) → home KPI renders', async ({ page }) => {
    await page.goto('/');
    if (authDisabled) {
      // AUTH_DISABLED deploy: '/' must render the overview directly — no /login redirect.
      await expect(page).not.toHaveURL(/\/login/);
    } else {
      // unauthenticated → middleware redirected to /login
      await page.locator('a[href="/api/auth/login"]').click(); // → Cognito Hosted UI
      await page.waitForURL(/amazoncognito\.com/, { timeout: 30_000 });
      // Classic Hosted UI renders duplicate desktop/mobile forms — target the visible one.
      await page.locator('input[name="username"]:visible').fill(process.env.E2E_EMAIL!);
      // a failed fill prints its value: wait for the field first, so that a missing one fails without it
      await expect(page.locator('input[name="password"]:visible')).toBeEditable();
      await page.locator('input[name="password"]:visible').fill(process.env.E2E_PASSWORD!);
      await page
        .locator('input[name="signInSubmitButton"]:visible, button[type="submit"]:visible')
        .first()
        .click();
      // PKCE callback → session cookie → overview.
    }
    // KPI card must render (an empty/collecting value still renders the card).
    await expect(kpi(page)).toBeVisible({ timeout: 30_000 });
    // Always write the storageState — the later specs consume it in both modes
    // (an anonymous state is fine when auth is disabled).
    await page.context().storageState({ path: authFile });
  });

  test('a link to an incident survives the login', async ({ request }) => {
    test.skip(authDisabled, 'there is no login');
    const res = await request.get('/incidents?id=20260101-0000-abcd', { maxRedirects: 0 });
    expect(res.headers().location).toContain('/login?next=%2Fincidents%3Fid%3D20260101-0000-abcd');
    expect(await (await request.get(res.headers().location)).text()).toContain('/api/auth/login?next=%2Fincidents%3Fid%3D20260101-0000-abcd');
  });

  test.describe(() => {
    test.use({ storageState: authFile });

    test('role tabs switch the rankings and survive a reload', async ({ page }) => {
      await page.goto('/');
      await expect(kpi(page)).toBeVisible({ timeout: 30_000 });
      // Tabs in the order infrastructure, network, Kubernetes; named by testid, not by language.
      const tabs = page.getByRole('main').getByRole('tab');
      const views = [
        { view: 'infra', ranking: 'rank-instances' },
        { view: 'network', ranking: 'rank-retrans-paths' },
        { view: 'kubernetes', ranking: 'rank-namespaces' },
      ];
      for (const [i, { view, ranking }] of views.entries()) {
        await tabs.nth(i).click();
        await expect(page).toHaveURL(new RegExp(`[?&]view=${view}(&|$)`));
        await expect(tabs.nth(i)).toHaveAttribute('aria-selected', 'true');
        await expect(inMain(page, ranking)).toBeVisible();
        for (const other of views) {
          if (other.view !== view) await expect(inMain(page, other.ranking)).toHaveCount(0);
        }
      }
      await page.reload();
      await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
      await expect(inMain(page, 'rank-namespaces')).toBeVisible({ timeout: 30_000 });
    });

    test('24h and a namespace chosen on the home are kept on /network, /cost, /insights and /anomalies', async ({ page }) => {
      await page.goto('/');
      await expect(kpi(page)).toBeVisible({ timeout: 30_000 });
      const [range, namespace] = [filterSelect(page, 'range'), filterSelect(page, 'namespace')];
      // The namespaces come from the live topology; take whichever is listed first.
      await expect.poll(() => namespace.locator('option').count(), { timeout: 30_000 }).toBeGreaterThan(1);
      const chosen = (await namespace.locator('option').nth(1).getAttribute('value'))!;
      await range.selectOption('24h');
      await namespace.selectOption(chosen);

      // Through the sidebar, whose links carry no query.
      const open = async (path: string) => {
        await page.locator(`a[href="${path}"]:visible`).first().click();
        await page.waitForURL((url) => url.pathname === path);
      };

      await open('/network');
      // Source scope, destination scope, range; the namespace is in the facet rail.
      await expect(inMain(page, 'network-page').locator('select').nth(2)).toHaveValue('24h');
      await expect(inMain(page, 'facet-rail').locator('input[name="facet-namespace"]:checked'))
        .toHaveValue(chosen, { timeout: 30_000 });

      for (const path of ['/cost', '/insights', '/anomalies']) {
        await open(path);
        await expect(filterSelect(page, 'range')).toHaveValue('24h');
        await expect(filterSelect(page, 'namespace')).toHaveValue(chosen);
      }
    });

    test('the refresh button calls /api/kpis again', async ({ page }) => {
      const isKpis = (url: string) => new URL(url).pathname === '/api/kpis';
      // A controllable clock, so that the 30 s poll can be stopped below.
      await page.clock.install();
      const first = page.waitForResponse((res) => isKpis(res.url()));
      await page.goto('/');
      await first;
      await expect(kpi(page)).toBeVisible({ timeout: 30_000 });
      // The only button with a busy state in the top bar.
      const refresh = page.getByTestId('topbar').locator('button[aria-busy]');
      await expect(refresh).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
      // With the page's timers frozen no poll can run: only the click can cause a request.
      await page.clock.pauseAt(Date.now() + 1_000);
      const again = page.waitForRequest((req) => isKpis(req.url()), { timeout: 3_000 });
      await refresh.click();
      await again;
    });

    test('with nfm-lang=en the server HTML is already English', async ({ page, baseURL }) => {
      await page.context().addCookies([{ name: 'nfm-lang', value: 'en', url: baseURL! }]);
      // page.request sends the context's cookies (session and language) and runs no script.
      const res = await page.request.get('/');
      expect(res.ok()).toBe(true);
      const html = await res.text();
      expect(html).toContain('<html lang="en"');
      expect(html).toContain('Operations home');
    });

    // Needs a collection of the last 900 s: an older one is delayed and the map names the delay instead.
    test('/system shows the last collection without a click', async ({ page }) => {
      const answer = answerOf(page, '/api/system');
      await page.goto('/system');
      const { collect } = await (await answer).json();
      expect(collect.ageSeconds !== null && collect.ageSeconds <= 900,
        `this spec needs a collection of the last 900 s, the last one is ${collect.ageSeconds} s old: check the collector`).toBe(true);
      // Compared with the answer itself, so that no live value is written down here.
      await expect(mapNode(page, 'collector')).toContainText(new RegExp(`\\D${Math.floor(collect.ageSeconds / 60)}\\D`));
      await expect(mapNode(page, 'nfm')).toContainText(`${collect.stats.succeeded}/${collect.stats.started}`);
      // The archive delay in seconds; "S3" itself has a digit.
      await expect(mapNode(page, 's3')).toContainText(/\d ?(초|s\b)/);
    });

    test('a page load can be measured and shows the network, DynamoDB and CloudWatch times', async ({ page }) => {
      const loaded = answerOf(page, '/api/system');
      await page.goto('/system');
      await loaded; // the page answers clicks from here on
      const main = page.getByRole('main');
      await main.getByRole('tab').nth(1).click();
      const answer = answerOf(page, '/api/system/trace');
      await main.getByRole('tabpanel').getByRole('button').first().click();
      const { record, flows, cloudwatch } = await (await answer).json();
      await expect(mapNode(page, 'alb')).toContainText(/\d ms/);
      for (const [name, source] of Object.entries({ record, flows, cloudwatch })) expect(source.ok, name).toBe(true);
      // The collection record is read on every request, so DynamoDB always has a time.
      await expect(mapNode(page, 'dynamodb')).toContainText(`${Math.max(record.ms, flows.ms)} ms`);
      // What the pod still had in memory was not read, so it has no time.
      await expect(mapNode(page, 'cloudwatch')).toContainText(cloudwatch.cached ? /캐시 사용|Cache used/ : `${cloudwatch.ms} ms`);
    });

    test('/topology draws every card, opens one and switches to the matrix', async ({ page }) => {
      const answer = answerOf(page, '/api/topology/map');
      await page.goto('/topology');
      const { cards } = await (await answer).json();
      const card = cards.find((c: { box: { kind: string; name: string | null } }) => c.box.kind === 'namespace' && c.box.name);
      expect(card, 'this spec needs traffic of a named workload in the last hour').toBeTruthy();
      const main = page.getByRole('main');
      await expect(main.locator('button[data-card]')).toHaveCount(cards.length);
      // With the keyboard: the card can lie outside the visible part of the map.
      await main.locator(`button[data-card="${card.id}"]`).press('Enter');
      await expect(inMain(page, 'map-detail').getByRole('heading', { level: 2 })).toHaveText(card.name);
      await inMain(page, 'topology-view-matrix').click();
      await expect(inMain(page, 'adjacency-matrix')).toBeVisible({ timeout: 30_000 });
    });

    test('/incidents lists what the judge recorded and opens one from its address', async ({ page }) => {
      const answer = answerOf(page, '/api/incidents');
      await page.goto('/incidents');
      const res = await answer;
      expect(res.status()).toBe(200);
      const { items, judge } = await res.json();
      // Also when nothing is recorded: the pods may read the table and the judge has run.
      expect(judge.cycleTs, 'the judge has not judged any collection').not.toBeNull();
      expect(Date.now() - Date.parse(judge.cycleTs), 'the judge is late: see docs/runbooks/incidents.md').toBeLessThan(20 * 60_000);
      await expect(page.getByRole('main').getByTestId('incident-row')).toHaveCount(items.length);
      if (items.length === 0) return;
      // The link in a message. Nothing is written: a note could never be removed again.
      await page.goto(`/incidents?id=${items[0].id}`);
      await expect(page.getByTestId('incident-panel').getByTestId('incident-facts')).toBeVisible();
    });

    test('/reports makes the report of the last closed week and offers it as CSV', async ({ page }) => {
      const answer = answerOf(page, '/api/reports/period');
      await page.goto('/reports');
      const res = await answer;
      expect(res.status()).toBe(200);
      const report = await res.json();
      // Every part comes from Athena or CloudWatch; null is a part that could not be read.
      for (const part of ['coverage', 'daily', 'namespaces', 'pairs', 'actions', 'cloudwatch']) expect(report[part], part).not.toBeNull();
      const doc = inMain(page, 'report-doc');
      await expect(doc.getByTestId('day')).toHaveCount(report.period.days * 3);
      const download = page.waitForEvent('download');
      await doc.getByTestId('report-categories').getByRole('button').first().click();
      expect((await download).suggestedFilename()).toBe(`nfm-report-week-${report.period.from}-categories.csv`);
    });

    test('the version in the top bar opens its changes, and another version can be chosen', async ({ page }) => {
      await page.goto('/');
      const version = page.getByTestId('app-version');
      await expect(version).toContainText(/v\d+\.\d+\.\d+/);
      const running = (await version.innerText()).match(/v\d+\.\d+\.\d+/)![0];
      await version.click();
      await expect(page).toHaveURL(/\/releases$/);
      const title = inMain(page, 'release').getByRole('heading', { level: 2 });
      await expect(title).toHaveText(running);
      await expect(inMain(page, 'release').getByRole('listitem').first()).toBeVisible();
      await page.getByRole('main').getByRole('link', { name: 'v0.1.0' }).click();
      await expect(page).toHaveURL(/\/releases\?v=0\.1\.0$/);
      await expect(title).toHaveText('v0.1.0');
    });

    test('the AI analysis button of a page shows its figures and explains them', async ({ page }) => {
      await page.goto('/network');
      await page.getByTestId('page-analyze').click();
      await expect(page.getByTestId('chat-figures')).toBeVisible({ timeout: 30_000 });
      const answer = page.getByTestId('chat-assistant-msg').last();
      await expect(page.getByTestId('chat-stop')).toBeHidden({ timeout: 90_000 });
      await expect(answer).toContainText(/\w{3}/);
      await expect(answer).not.toContainText(/error|오류/i);
    });

    test('the system map has an icon for every AWS service and names the model of the Decider', async ({ page }) => {
      const missing: string[] = [];
      page.on('response', (r) => { if (r.url().includes('/aws-icons/') && !r.ok()) missing.push(r.url()); });
      await page.goto('/system');
      await expect(page.locator('[data-node="decider"]')).toContainText('Decider - Strands v2 (Gemma 4)');
      await expect(page.locator('[data-node] image')).toHaveCount(21);
      await page.waitForLoadState('load');
      expect(missing).toEqual([]);
    });

    test('chat SSE streams tokens', async ({ page }) => {
      await page.goto('/');
      await expect(kpi(page)).toBeVisible({ timeout: 30_000 });
      await page.getByTestId('floating-chat-fab').click();
      await page.getByTestId('chat-input').fill('top talker pod?');
      await page.getByTestId('chat-send').click();
      // Bedrock streaming can be slow on a cold path — allow up to 90s.
      const assistantMsg = page.getByTestId('chat-assistant-msg').last();
      await expect(assistantMsg).toContainText(/\w/, { timeout: 90_000 });
      // A rendered bubble is not enough — an error bubble also carries text.
      await expect(assistantMsg).not.toContainText(/error|오류|⚠️/i);
    });

    test.describe(() => {
      test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

      test('iphone viewport has no horizontal scroll', async ({ page }) => {
        await page.goto('/');
        await expect(kpi(page)).toBeVisible({ timeout: 30_000 });
        const { scrollWidth, clientWidth } = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        expect(scrollWidth, 'documentElement must not overflow horizontally')
          .toBeLessThanOrEqual(clientWidth);
      });
    });
  });
});
