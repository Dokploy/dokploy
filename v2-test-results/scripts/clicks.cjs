const { chromium } = require('playwright');
const B = 'http://localhost:3000';
const PID = '-xVM-HjsK4Rn0Vvq6RCRV', ENV = 'ls8jszx9PRLsmEr45a3oB', APP = 'jsm5cPDwDfH03E-d11DZI';
const results = { push: (r) => { all.push(r); console.log(r.join(' | ')); } }; const all = [];
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ storageState: 'state.json', viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(5000);
  const errs = [];
  p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
  const path = () => p.url().replace(B, '');
  const settle = async () => { await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(700); };
  const step = async (name, fn, expect) => {
    errs.length = 0;
    try {
      await fn(); await settle();
      const ok = expect ? (typeof expect === 'function' ? await expect() : path().startsWith(expect)) : true;
      results.push([ok && !errs.length ? 'OK ' : 'FAIL', name, path(), errs[0] || '']);
    } catch (e) { results.push(['FAIL', name, path(), e.message.split('\n')[0].slice(0, 160)]); }
  };
  const go = async (u) => { await p.goto(B + u); await settle(); };

  // Header
  await go('/v2/projects');
  await step('header → Infrastructure', () => p.getByRole('link', { name: 'Infrastructure', exact: true }).first().click(), '/v2/infrastructure');
  await step('header → Settings', () => p.getByRole('link', { name: 'Settings', exact: true }).first().click(), '/v2/settings');
  await step('header → Projects', () => p.getByRole('link', { name: 'Projects', exact: true }).first().click(), '/v2/projects');
  await step('avatar → Profile', async () => { await p.locator('header button').last().click(); await p.getByRole('menuitem', { name: 'Profile' }).click(); }, '/v2/settings?section=profile');
  await step('avatar → Switch to classic (must stay classic)', async () => { await p.locator('header button').last().click(); await p.getByRole('menuitem', { name: /classic/i }).click(); }, '/dashboard/projects');
  await step('classic → Try the new design', async () => { await p.locator('button:has(span.sr-only), [data-sidebar="menu-button"]').last().click().catch(()=>{}); const item = p.getByRole('menuitem', { name: /new design/i }); if (!(await item.count())) { await p.getByRole('button').filter({ hasText: /admin|AD/i }).last().click(); } await p.getByRole('menuitem', { name: /new design/i }).click(); }, '/v2/projects');

  // Projects
  await go('/v2/projects');
  await step('projects: list view', () => p.getByRole('button', { name: /list/i }).first().click(), () => p.locator('table').count().then(c => c > 0));
  await step('projects: grid view', () => p.getByRole('button', { name: /grid/i }).first().click());
  await step('projects: search', () => p.getByPlaceholder(/search projects/i).fill('blog'), () => p.getByText('acme-store').count().then(c => c === 0));
  await step('projects: clear search', () => p.getByPlaceholder(/search projects/i).fill(''), () => p.getByText('acme-store').count().then(c => c > 0));
  await step('projects: Deploying chip', () => p.getByRole('button', { name: /^deploying$/i }).click());
  await step('projects: All chip', () => p.getByRole('button', { name: /^all$/i }).click());
  await step('projects: card → project canvas', () => p.getByText('acme-store', { exact: true }).first().click(), `/v2/project/${PID}`);
  await go('/v2/projects');
  await step('projects: card menu opens', async () => { await p.locator('button[aria-haspopup="menu"]').nth(1).click(); }, () => p.getByRole('menu').count().then(c => c > 0));
  await p.keyboard.press('Escape');
  await step('projects: Create Project → lands in v2 project', async () => {
    await p.getByRole('button', { name: /create project/i }).click();
    await p.getByRole('dialog').getByLabel(/name/i).first().fill('clicktest');
    await p.getByRole('dialog').getByRole('button', { name: /^create$/i }).click();
    await p.waitForURL(/\/(v2|dashboard)\/project\//, { timeout: 10000 });
  }, '/v2/project/');
  await step('projects: Import project dialog', async () => { await go('/v2/projects'); await p.getByRole('button', { name: /import project/i }).click(); }, () => p.getByRole('dialog').count().then(c => c > 0));
  await p.keyboard.press('Escape');

  // Project canvas
  await go(`/v2/project/${PID}`);
  await step('canvas: click node → panel', () => p.getByText('web', { exact: true }).first().click(), () => Promise.resolve(p.url().includes('service=')));
  for (const t of ['Logs', 'Environment', 'Domains', 'Deployments']) await step(`panel tab ${t}`, () => p.getByRole('tab', { name: t }).last().click());
  await step('panel: All settings → expanded', () => p.getByRole('button', { name: /all settings/i }).click(), () => p.getByText('Configure', { exact: true }).count().then(c => c > 0));
  for (const s of ['General', 'Deployments', 'Preview Deployments', 'Logs', 'Monitoring', 'Environment', 'Domains', 'Advanced', 'Schedules', 'Volume Backups', 'Patches'])
    await step(`expanded: ${s}`, () => p.locator('nav, aside').getByText(s, { exact: true }).first().click(), () => Promise.resolve(p.url().includes('tab=')));
  await step('expanded: close', () => p.getByRole('button', { name: /close/i }).last().click());
  await go(`/v2/project/${PID}`);
  await step('canvas: right-click menu', () => p.getByText('api', { exact: true }).first().click({ button: 'right' }), () => p.getByRole('menu').count().then(c => c > 0));
  await p.keyboard.press('Escape');
  await step('canvas: Create menu', () => p.getByRole('button', { name: /^create$/i }).first().click(), () => p.getByRole('menu').count().then(c => c > 0));
  await p.keyboard.press('Escape');
  await go(`/v2/project/${PID}`);
  await step('canvas: Create → Application dialog', async () => { await p.getByRole('button', { name: /^create$/i }).first().click(); await p.getByRole('menuitem', { name: /application/i }).first().click(); }, () => p.getByRole('dialog').count().then(c => c > 0));
  await p.keyboard.press('Escape');
  await go(`/v2/project/${PID}`);
  await step('project tab: Shared variables', () => p.getByRole('tab', { name: /shared variables/i }).click());
  await step('project tab: Settings', () => p.getByRole('tab', { name: /^settings$/i }).click());
  await step('breadcrumb → Projects', () => p.getByRole('link', { name: /^projects$/i }).last().click(), '/v2/projects');
  for (const sid of ['cpTpT5VJvLLfcXyUmZmJZ', '_pDcMyFqrMkNxcCv_Lelg', 'uFapxUp8RxLlQmLO11CCB'])
    await step(`panel for service ${sid}`, () => go(`/v2/project/${PID}?service=${sid}`), () => p.getByRole('tab').count().then(c => c > 0));

  // Infrastructure
  await go('/v2/infrastructure');
  for (const s of ['Monitoring', 'Containers', 'Swarm', 'Networks', 'Traefik', 'Requests', 'Sandboxes', 'Overview'])
    await step(`infra: ${s}`, () => p.getByRole('tab', { name: s }).first().click(), `/v2/infrastructure`);
  await step('infra: add server dialog', () => p.locator('aside button, button').filter({ hasText: '' }).first().click());

  // Settings nav + nested
  await go('/v2/settings');
  for (const s of ['Sessions', 'Members', 'SSO', 'Audit Logs', 'Tags', 'Whitelabeling', 'Git', 'Registries', 'DNS Providers', 'S3 Destinations', 'Notifications', 'AI', 'Logs & Metrics', 'Secrets', 'SSH Keys', 'Certificates', 'Web Server', 'Remote Servers', 'Builds', 'License', 'Profile'])
    await step(`settings nav: ${s}`, () => p.getByRole('link', { name: s, exact: true }).first().click(), '/v2/settings?section=');
  await go('/v2/settings?section=dns');
  await step('dns: provider → zones (nested)', () => p.getByRole('link', { name: /view domains/i }).first().click(), '/v2/settings/dns/dnsp_test');
  await step('dns zones: back link → dns list', () => p.getByRole('link').filter({ hasText: /back|dns providers/i }).first().click(), '/v2/settings?section=dns');
  await step('dns: zone page direct', () => go('/v2/settings/dns/dnsp_test/zone123'), '/v2/settings/dns/dnsp_test/zone123');
  await step('dns zone: back → provider zones', () => p.getByRole('link').filter({ hasText: /back|zones/i }).first().click(), '/v2/settings/dns/dnsp_test');
  await step('whitelabeling: Go to License', async () => { await go('/v2/settings?section=whitelabeling'); await p.getByRole('link', { name: /go to license/i }).or(p.getByRole('button', { name: /go to license/i })).click(); }, '/v2/settings?section=license');

  // Programmatic classic navigations while in v2 (what shared components do)
  const map = [
    ['/dashboard/projects', '/v2/projects'], ['/dashboard/home', '/v2/projects'],
    [`/dashboard/project/${PID}/environment/${ENV}`, `/v2/project/${PID}?environmentId=${ENV}`],
    [`/dashboard/project/${PID}/environment/${ENV}/services/application/${APP}?tab=domains`, `/v2/project/${PID}?environmentId=${ENV}&service=${APP}&tab=domains`],
    ['/dashboard/settings/server', '/v2/settings?section=web-server'], ['/dashboard/settings/users', '/v2/settings?section=members'],
    ['/dashboard/settings/git-providers', '/v2/settings?section=git'], ['/dashboard/settings/ssh-keys', '/v2/settings?section=ssh-keys'],
    ['/dashboard/settings/registry', '/v2/settings?section=registry'], ['/dashboard/settings/destinations', '/v2/settings?section=destinations'],
    ['/dashboard/settings/ai', '/v2/settings?section=ai'], ['/dashboard/settings/certificates', '/v2/settings?section=certificates'],
    ['/dashboard/settings/dns', '/v2/settings?section=dns'], ['/dashboard/settings/dns/dnsp_test', '/v2/settings/dns/dnsp_test'],
    ['/dashboard/settings/dns/dnsp_test/zone123', '/v2/settings/dns/dnsp_test/zone123'],
    ['/dashboard/docker', '/v2/infrastructure?section=containers'], ['/dashboard/traefik', '/v2/infrastructure?section=traefik'],
    ['/dashboard/monitoring', '/v2/infrastructure?section=monitoring'], ['/dashboard/requests', '/v2/infrastructure?section=requests'],
    ['/dashboard/sandboxes', '/v2/infrastructure?section=sandboxes'],
  ];
  await go('/v2/projects');
  for (const [from, to] of map) {
    await step(`redirect ${from}`, async () => {
      await p.evaluate((href) => { const a = document.createElement('a'); a.href = href; a.textContent = 'x'; a.id = 'tst'; document.body.appendChild(a); }, from);
      await p.evaluate((href) => window.__TSR_ROUTER__ ? window.__TSR_ROUTER__.navigate({ href }) : null, from);
      await p.waitForTimeout(800);
    }, () => Promise.resolve(decodeURIComponent(path()) === to || path() === to));
    if (!path().startsWith('/v2')) await go('/v2/projects');
  }
  await step('direct /dashboard/settings/server (no v2 context) stays classic', () => go('/dashboard/settings/server'), '/dashboard/settings/server');

  await b.close();
  console.log('TOTAL', all.length, 'FAIL', all.filter(r => r[0] === 'FAIL').length);
})();
