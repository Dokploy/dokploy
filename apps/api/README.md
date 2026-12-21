```
npm install
npm run dev
```

```
open http://localhost:3000
```

## Queue

Deployments are queued with [pg-boss](https://pgboss.io) in the Dokploy database (schema `pgboss`). Each service deploys one at a time, and each server runs up to its `buildsConcurrency` builds at once, oldest first, like the self-hosted queue. Changing `buildsConcurrency` also applies to jobs already queued.
