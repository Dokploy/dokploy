const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ storageState: 'state.json' });
  const call = async (path, json, label) => { const r = await ctx.request.post(`http://localhost:3000/api/trpc/${path}`, { headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' }, data: { json } }); const t = await r.text(); console.log(r.status() === 200 ? 'OK ' : 'ERR', label || path, r.status() === 200 ? '' : t.slice(0, 300)); };
  const ENV = 'ls8jszx9PRLsmEr45a3oB';
  await call('libsql.create', { name: 'libsql', appName: 'acme-libsql', environmentId: ENV, databaseUser: 'app', dockerImage: 'ghcr.io/tursodatabase/libsql-server:latest', databasePassword: 'secretpass123', description: 'Edge db', sqldNode: 'primary', sqldPrimaryUrl: null, enableNamespaces: false, serverId: null });
  await b.close();
})();
