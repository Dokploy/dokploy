const { chromium } = require('playwright');
const B = 'http://localhost:3000';
const PID = '-xVM-HjsK4Rn0Vvq6RCRV', ENV = 'ls8jszx9PRLsmEr45a3oB';
const log = (...a) => console.log(...a);
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ storageState: 'state.json', viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(4000);
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 140)));
  const settle = async () => { await p.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {}); await p.waitForTimeout(500); };
  const path = () => p.url().replace(B, '');
  const badText = async () => { const t = await p.locator('body').innerText().catch(() => ''); const m = t.match(/Not Found|Something went wrong|Page not found|404/); return m ? m[0] : ''; };

  // Build state list from real data
  const api = async (q, input) => { const r = await ctx.request.get(`${B}/api/trpc/${q}${input ? '?input=' + encodeURIComponent(JSON.stringify({ json: input })) : ''}`); try { return JSON.parse(await r.text()).result.data.json } catch { return null } };
  const states = ['/v2/projects', '/v2/projects?view=list'];
  const projects = await api('project.all');
  for (const pr of projects || []) {
    for (const env of pr.environments || []) {
      states.push(`/v2/project/${pr.projectId}?environmentId=${env.environmentId}`);
      const e = await api('environment.one', { environmentId: env.environmentId });
      const svcs = [...(e?.applications || []).map(s => s.applicationId), ...(e?.compose || []).map(s => s.composeId),
        ...['postgres', 'mysql', 'mariadb', 'mongo', 'redis', 'libsql'].flatMap(k => (e?.[k] || []).map(s => s[k + 'Id'] || s.libsqlId))];
      for (const s of svcs.filter(Boolean)) states.push({ svc: `/v2/project/${pr.projectId}?environmentId=${env.environmentId}&service=${s}` });
    }
  }
  for (const srv of ['', 'srv_worker', 'srv_build']) states.push({ infra: `/v2/infrastructure${srv ? '?serverId=' + srv : ''}` });
  states.push({ settings: '/v2/settings' });
  states.push('/v2/settings/dns/dnsp_test', '/v2/settings/dns/dnsp_test/zone1', '/v2/sandbox/sbx_test');

  // Expand composite states into concrete URLs
  const urls = [];
  for (const s of states) {
    if (typeof s === 'string') { urls.push(s); continue; }
    if (s.svc) {
      urls.push(s.svc);
      for (const t of ['deployments', 'logs', 'environment', 'domains', 'backups']) urls.push(`${s.svc}&tab=${t}`);
      await p.goto(B + s.svc + '&tab=general'); await settle();
      const navIds = await p.$$eval('a[href*="tab="], button', els => els.map(e => e.getAttribute('href') || '').filter(h => h.includes('tab=')).map(h => new URL(h, location.origin).searchParams.get('tab')));
      const labels = await p.locator('aside, nav').locator('button, a').allInnerTexts().catch(() => []);
      urls.push(`${s.svc}&tab=general`); for (const id of new Set(navIds)) if (id) urls.push(`${s.svc}&tab=${id}`);
      for (const l of labels) { const id = l.trim().toLowerCase().replace(/\s+/g, '-'); if (/^[a-z-]{3,25}$/.test(id)) urls.push(`${s.svc}&tab=${id}`); }
    }
    if (s.infra) for (const sec of ['overview', 'monitoring', 'containers', 'swarm', 'networks', 'traefik', 'requests', 'sandboxes']) urls.push(`${s.infra}${s.infra.includes('?') ? '&' : '?'}section=${sec}`);
    if (s.settings) for (const sec of 'profile sessions members sso audit-logs tags whitelabeling git registry dns destinations notifications ai logs-and-metrics secrets ssh-keys certificates web-server servers builds license'.split(' ')) urls.push(`/v2/settings?section=${sec}`);
  }
  const uniqueUrls = [...new Set(urls)];
  log('STATES', uniqueUrls.length);

  // Visit each state, check it renders, collect links (page + menus)
  const links = new Map(); // key -> {state, kind, href, text, trigger}
  for (const u of uniqueUrls) {
    errs.length = 0;
    await p.goto(B + u); await settle();
    const bad = await badText();
    if (errs.length || bad || !path().startsWith('/v2')) log('STATE-FAIL', u, '→', path(), bad, errs[0] || '');
    const anchors = await p.$$eval('a[href]', els => els.filter(e => e.offsetParent !== null).map(e => ({ href: e.getAttribute('href'), text: (e.innerText || e.getAttribute('aria-label') || '').trim().slice(0, 40) })));
    for (const a of anchors) { const key = a.href.split('?')[0].replace(/[A-Za-z0-9_-]{15,}/g, ':id') + '|' + a.text.split('\n')[0]; if (!links.has(key)) links.set(key, { state: u, kind: 'a', ...a }); }
    const triggers = await p.locator('main [aria-haspopup="menu"]:visible').count();
    for (let i = 0; i < Math.min(triggers, 12); i++) {
      try {
        await p.locator('main [aria-haspopup="menu"]:visible').nth(i).click(); await p.waitForTimeout(300);
        const items = await p.$$eval('[role=menu] a[href]', els => els.map(e => ({ href: e.getAttribute('href'), text: e.innerText.trim().slice(0, 40) })));
        for (const a of items) { const key = 'menu|' + a.href.split('?')[0].replace(/[A-Za-z0-9_-]{15,}/g, ':id') + '|' + a.text; if (!links.has(key)) links.set(key, { state: u, kind: 'menu', trigger: i, ...a }); }
        await p.keyboard.press('Escape');
      } catch {}
    }
  }
  log('LINKS', links.size);

  // Click each unique link from its state and verify the destination
  let fail = 0;
  for (const [key, l] of links) {
    if (/^(https?:|mailto:)/.test(l.href) && !l.href.startsWith(B)) { log('EXT ', l.href, `"${l.text}"`); continue; }
    errs.length = 0;
    try {
      await p.goto(B + l.state); await settle();
      if (l.kind === 'menu') { await p.locator('main [aria-haspopup="menu"]:visible').nth(l.trigger).click(); await p.waitForTimeout(300); await p.locator(`[role=menu] a[href="${l.href}"]`).first().click(); }
      else await p.locator(`a[href="${l.href}"]:visible`).first().click();
      await settle();
      const dest = path(); const bad = await badText();
      const classicOk = /classic/i.test(l.text) && dest.startsWith('/dashboard');
      const ok = (dest.startsWith('/v2') || classicOk) && !bad && !errs.length;
      if (!ok) fail++;
      log(ok ? 'OK  ' : 'FAIL', `[${l.kind}] "${l.text.split('\n')[0]}"`, l.href, '→', dest, bad, errs[0] || '', ok ? '' : `(from ${l.state})`);
    } catch (e) { fail++; log('FAIL', `[${l.kind}] "${l.text}"`, l.href, 'click error', e.message.split('\n')[0].slice(0, 100), `(from ${l.state})`); }
  }
  log('DONE links', links.size, 'fail', fail);
  await b.close();
})();
