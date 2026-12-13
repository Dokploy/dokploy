// Re-export the shared pool so the app and @dokploy/server never open two pools.
export { and, db, dbUrl, eq } from "@dokploy/server/db";
