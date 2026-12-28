import { readFile } from "node:fs/promises";
import { checkHeartbeat, heartbeatPath } from "./heartbeat.js";

try {
  const value: unknown = JSON.parse(await readFile(heartbeatPath(), "utf8"));
  const result = checkHeartbeat(value);
  if (!result.healthy) {
    console.error(result.reason);
    process.exitCode = 1;
  }
} catch {
  console.error("collector heartbeat unavailable");
  process.exitCode = 1;
}
