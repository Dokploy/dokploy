const { chromium } = require('playwright');
const keys = "profile sessions members sso audit-logs tags whitelabeling git registry dns destinations notifications ai logs-and-metrics secrets ssh-keys certificates web-server servers builds billing cloud-servers invoices license".split(' ');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ storageState:'state.json', viewport:{width:1440,height:900} }); const p = await ctx.newPage();
  const errs=[]; p.on('pageerror',e=>errs.push(e.message.slice(0,150)));
  for (const k of keys) {
    errs.length=0;
    await p.goto(`http://localhost:3000/v2/settings?section=${k}`); await p.waitForLoadState('networkidle').catch(()=>{}); await p.waitForTimeout(800);
    const title = await p.locator('h1').first().innerText().catch(()=>'?');
    const txt = (await p.locator('main').innerText().catch(()=>'')).replace(/\s+/g,' ');
    const sec = new URL(p.url()).searchParams.get('section');
    await p.screenshot({ path:`settings/${k}.png` });
    console.log(k.padEnd(17), '→', sec, '|', title, '|', txt.length, 'chars', errs.length? 'ERR '+errs[0]:'', /something went wrong|error/i.test(txt)?'(text mentions error)':'');
  }
  await b.close();
})();
