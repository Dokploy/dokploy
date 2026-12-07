const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ storageState:'state.json' });
  const call = async (path, json) => { const r = await ctx.request.post(`http://localhost:3000/api/trpc/${path}`,{ headers:{origin:'http://localhost:3000','content-type':'application/json'}, data:{json} }); const t = await r.text(); console.log(path, r.status(), t.slice(0,300)); try { return JSON.parse(t).result.data.json } catch { return null } };
  for (const [name, desc] of [['acme-store','E-commerce storefront and APIs'],['internal-tools','Admin dashboards'],['blog','Marketing site']]) {
    const p = await call('project.create', { name, description: desc });
    const envId = p?.environment?.environmentId || p?.project?.environments?.[0]?.environmentId;
    console.log('env', envId, JSON.stringify(p).slice(0,300));
    if (!envId) continue;
    await call('application.create', { name: 'web', appName: `${name}-web`, environmentId: envId });
    if (name==='acme-store') {
      await call('application.create', { name: 'api', appName: `${name}-api`, environmentId: envId });
      await call('postgres.create', { name: 'db', appName: `${name}-db`, environmentId: envId, databaseName:'app', databaseUser:'app', databasePassword:'secretpass123', dockerImage:'postgres:16' });
      await call('redis.create', { name: 'cache', appName: `${name}-cache`, environmentId: envId, databasePassword:'secretpass123', dockerImage:'redis:7' });
      await call('compose.create', { name: 'workers', appName: `${name}-workers`, environmentId: envId, composeType:'docker-compose' });
    }
  }
  await b.close();
})();
