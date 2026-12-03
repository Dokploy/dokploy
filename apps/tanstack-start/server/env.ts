import path from "node:path";
import { config } from "dotenv";

const dokployDir = path.resolve(import.meta.dirname, "../../dokploy");

// Loaded before @dokploy/server, which reads its configuration at import time.
config({ path: path.resolve(import.meta.dirname, "../.env") });
config({ path: path.join(dokployDir, ".env") });

// In development Dokploy keeps its files under <cwd>/.docker; share the Next app's.
if (process.env.NODE_ENV !== "production") {
	process.chdir(dokployDir);
}
