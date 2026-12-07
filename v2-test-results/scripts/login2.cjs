const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport:{width:1440,height:900} });
  const r = await ctx.request.post('http://localhost:3000/api/auth/sign-in/email',{ headers:{origin:'http://localhost:3000'}, data:{email:'admin@example.com',password:'Passw0rd!2345'} });
  console.log(r.status(), (await ctx.cookies()).map(c=>c.name+(c.secure?'(secure)':'')));
  const p = await ctx.newPage(); await p.goto('http://localhost:3000/dashboard/projects'); await p.waitForLoadState('networkidle'); console.log(p.url());
  await ctx.storageState({ path: 'state.json' }); await b.close();
})();
