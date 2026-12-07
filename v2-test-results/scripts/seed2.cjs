const { chromium } = require('playwright');
const ids = {};
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ storageState: 'state.json' });
  const call = async (path, json, label) => {
    const r = await ctx.request.post(`http://localhost:3000/api/trpc/${path}`, { headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' }, data: { json } });
    const t = await r.text(); let d = null; try { d = JSON.parse(t).result.data.json } catch {}
    console.log(r.status() === 200 ? 'OK ' : 'ERR', label || path, r.status() === 200 ? '' : t.slice(0, 260));
    return d;
  };
  const get = async (path, input) => { const r = await ctx.request.get(`http://localhost:3000/api/trpc/${path}?input=${encodeURIComponent(JSON.stringify({ json: input }))}`); try { return JSON.parse(await r.text()).result.data.json } catch { return null } };
  const PID = '-xVM-HjsK4Rn0Vvq6RCRV', ENV = 'ls8jszx9PRLsmEr45a3oB', APP = 'jsm5cPDwDfH03E-d11DZI', API = 'c92jb737GDCb8bRCipaXg', COMPOSE = 'uFapxUp8RxLlQmLO11CCB', PG = 'cpTpT5VJvLLfcXyUmZmJZ';

  const staging = await call('environment.create', { name: 'staging', description: 'Staging env', projectId: PID });
  ids.staging = staging?.environmentId;
  if (ids.staging) await call('application.create', { name: 'web-staging', appName: 'acme-web-stg', environmentId: ids.staging }, 'app in staging');
  const db = { databasePassword: 'secretpass123' };
  await call('mysql.create', { name: 'mysql', appName: 'acme-mysql', environmentId: ENV, databaseName: 'app', databaseUser: 'app', databaseRootPassword: 'rootpass123', dockerImage: 'mysql:8', ...db });
  await call('mariadb.create', { name: 'mariadb', appName: 'acme-maria', environmentId: ENV, databaseName: 'app', databaseUser: 'app', databaseRootPassword: 'rootpass123', dockerImage: 'mariadb:11', ...db });
  await call('mongo.create', { name: 'mongo', appName: 'acme-mongo', environmentId: ENV, databaseUser: 'app', dockerImage: 'mongo:7', ...db });
  await call('libsql.create', { name: 'libsql', appName: 'acme-libsql', environmentId: ENV, databaseUser: 'app', dockerImage: 'ghcr.io/tursodatabase/libsql-server:latest', ...db });
  await call('domain.create', { host: 'web.acme.test', path: '/', port: 3000, https: false, certificateType: 'none', applicationId: APP, domainType: 'application' }, 'domain app');
  await call('domain.create', { host: 'api.acme.test', path: '/', port: 8080, https: true, certificateType: 'letsencrypt', applicationId: API, domainType: 'application' }, 'domain api');
  await call('domain.create', { host: 'workers.acme.test', path: '/', port: 80, https: false, certificateType: 'none', composeId: COMPOSE, serviceName: 'worker', domainType: 'compose' }, 'domain compose');
  const tag = await call('tag.create', { name: 'production', color: '#22c55e' }); ids.tag = tag?.tagId;
  await call('tag.create', { name: 'internal', color: '#3b82f6' });
  const key = await get('sshKey.generate', { type: 'ed25519' }) || await call('sshKey.generate', { type: 'ed25519' });
  if (key) { const k = await call('sshKey.create', { name: 'deploy-key', description: 'Main key', privateKey: key.privateKey, publicKey: key.publicKey }); }
  const keys = await get('sshKey.all', {}); ids.sshKeyId = keys?.[0]?.sshKeyId;
  await call('server.create', { name: 'worker-01', description: 'Remote worker', ipAddress: '10.0.0.5', port: 22, username: 'root', sshKeyId: ids.sshKeyId, serverType: 'deploy' });
  await call('server.create', { name: 'builder-01', description: 'Build server', ipAddress: '10.0.0.6', port: 22, username: 'root', sshKeyId: ids.sshKeyId, serverType: 'build' });
  await call('destination.create', { name: 's3-backups', provider: 'AWS', accessKey: 'AKIA', secretAccessKey: 'secret', bucket: 'acme-backups', region: 'us-east-1', endpoint: 'https://s3.amazonaws.com' });
  await call('registry.create', { registryName: 'ghcr', username: 'acme', password: 'token', registryUrl: 'ghcr.io', registryType: 'cloud', imagePrefix: 'acme' });
  await call('notification.createSlack', { name: 'slack-alerts', webhookUrl: 'https://hooks.slack.com/services/x', channel: '#alerts', appBuildError: true, databaseBackup: true, dokployRestart: true, appDeploy: true, dockerCleanup: true, serverThreshold: false, volumeBackup: false });
  await call('certificate.create', { name: 'acme-cert', certificateData: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----', privateKey: '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----', autoRenew: false });
  const dests = await get('destination.all', {}); ids.dest = dests?.[0]?.destinationId;
  if (ids.dest) await call('backup.create', { schedule: '0 3 * * *', prefix: 'daily', destinationId: ids.dest, database: 'app', enabled: true, databaseType: 'postgres', postgresId: PG, keepLatestCount: 7, backupType: 'database' });
  await call('schedule.create', { name: 'nightly-cleanup', cronExpression: '0 2 * * *', command: 'echo hi', shellType: 'bash', scheduleType: 'application', applicationId: APP, enabled: true });
  console.log(JSON.stringify(ids));
  await b.close();
})();
