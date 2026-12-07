const { chromium } = require('playwright');
const PID = '-xVM-HjsK4Rn0Vvq6RCRV', APP = 'jsm5cPDwDfH03E-d11DZI';
const pages = [
  ['projects', '/v2/projects'],
  ['project', `/v2/project/${PID}`],
  ['service', `/v2/project/${PID}?service=${APP}`],
  ['infra', '/v2/infrastructure'],
  ['settings', '/v2/settings'],
];
(async () => {
  const b = await chromium.launch();
  for (const [vp, size] of [['d', { width: 1440, height: 900 }], ['m', { width: 390, height: 844 }]]) {
    const ctx = await b.newContext({ storageState: 'state.json', viewport: size });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(e.message));
    p.on('console', m => m.type() === 'error' && errs.push(m.text().slice(0, 200)));
    for (const [n, u] of pages) {
      errs.length = 0;
      const r = await p.goto('http://localhost:3000' + u).catch(e => ({ status: () => e.message }));
      await p.waitForLoadState('networkidle').catch(() => {});
      await p.waitForTimeout(1200);
      await p.screenshot({ path: `shot-${vp}-${n}.png` });
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      console.log(vp, n, r.status?.(), p.url().replace('http://localhost:3000', ''), overflow ? 'H-OVERFLOW' : '', errs.filter(e => !/Stripe|favicon|posthog/i.test(e)).slice(0, 3).join(' | '));
    }
    await ctx.close();
  }
  await b.close();
})();
