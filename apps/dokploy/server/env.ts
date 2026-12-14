import path from "node:path";
import { config } from "dotenv";

const appDir = path.resolve(import.meta.dirname, "..");

// Loaded before @dokploy/server, which reads its configuration at import time.
config({ path: path.join(appDir, ".env") });

// In development Dokploy keeps its files under <cwd>/.docker.
if (process.env.NODE_ENV !== "production") {
	process.chdir(appDir);
}
