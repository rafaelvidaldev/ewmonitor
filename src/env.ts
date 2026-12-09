import { config as loadDotenv } from "dotenv";
import { parseEnv } from "@neon/env";
import neonConfig from "../neon.js";

// Load .env.local (created by `neon deploy` / `neon env pull`), falling back to .env
loadDotenv({ path: ".env.local", quiet: true });
loadDotenv({ quiet: true });

export const neonEnv = parseEnv(neonConfig, [
  "DATABASE_URL",
  "NEON_AUTH_BASE_URL",
  "NEON_AUTH_JWKS_URL",
]);

export const PORT = Number(process.env.PORT ?? 3000);
