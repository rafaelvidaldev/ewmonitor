import { pathToFileURL } from "node:url";

const DEFAULT_PUBLIC_URL = "https://ewmonitor-nu.vercel.app";

async function request(fetchImpl, url, opts = {}) {
  return fetchImpl(url, { ...opts, redirect: "error", signal: AbortSignal.timeout(15_000) });
}

/** Read-only: does not trigger releases, collectors, logins or changes in production. */
export async function verifyDeployment({
  repository, commit, githubToken, publicUrl = DEFAULT_PUBLIC_URL,
  fetchImpl = globalThis.fetch, sleep = (ms) => new Promise(r => setTimeout(r, ms)),
  attempts = 30, intervalMs = 10_000,
}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") || !/^[a-f0-9]{40}$/i.test(commit ?? ""))
    throw new Error("Repository or expected commit missing/invalid");
  const target = new URL(publicUrl);
  if (target.origin !== DEFAULT_PUBLIC_URL || target.pathname !== "/")
    throw new Error("Only the authorized production origin can be checked");
  const statusUrl = `https://api.github.com/repos/${repository}/commits/${commit}/status`;
  const headers = { Accept: "application/vnd.github+json", ...(githubToken ? {Authorization: `Bearer ${githubToken}`} : {}) };
  let observed = "unknown";
  for (let n = 0; n < attempts; n += 1) {
    const statusRes = await request(fetchImpl, statusUrl, { headers });
    if (!statusRes.ok) throw new Error(`GitHub deployment status HTTP ${statusRes.status}`);
    const json = await statusRes.json();
    const vercel = Array.isArray(json.statuses) ? json.statuses.find(s => s.context === "Vercel") : undefined;
    observed = vercel?.state ?? "not reported";
    if (observed === "failure" || observed === "error") throw new Error("Vercel reports a failed deployment. Review the deployment logs before declaring publication.");
    if (observed === "success") {
      const health = await request(fetchImpl, `${target.origin}/health`, {headers: {Accept: "application/json", "Cache-Control": "no-store"}});
      if (health.ok) {
        let body;
        try { body = await health.json(); } catch { body = null; }
        if (body?.commit === commit && (body?.ok === true || body?.status === "ok")) {
          const page = await request(fetchImpl, target.origin, {headers: {Accept: "text/html", "Cache-Control": "no-store"}});
          if (page.ok && page.headers.get("content-type")?.includes("text/html"))
            return { verified: true, commit, origin: target.origin };
        }
      }
      observed = "Vercel success, production SHA or smoke test not confirmed";
    }
    if (n + 1 < attempts) await sleep(intervalMs);
  }
  throw new Error(`Publication not verified: ${observed}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyDeployment({
    repository: process.env.GITHUB_REPOSITORY,
    commit: process.env.GITHUB_SHA,
    githubToken: process.env.GH_TOKEN,
  }).then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error(error instanceof Error ? error.message : "Publication verification failed");
    process.exitCode = 1;
  });
}
