import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Server } from "node:http";
import {
  deleteSetting,
  getGithubToken,
  getInstanceSecret,
  getLatestTaskStep,
  getRepoByFullName,
  getSetting,
  listRepos,
  listTaskSteps,
  listTasks,
  repoToCard,
  setRepoEnabled,
  setSetting,
} from "../db/index.js";
import {
  getGithubClientId,
  pollGithubDeviceLogin,
  setGithubClientId,
  startGithubDeviceLogin,
} from "../github/oauth.js";
import { syncAllRepos } from "../github/sync.js";
import { GithubClient } from "../github/client.js";
import { APP_VERSION, getWebPort } from "../config.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export interface WebServerInfo {
  port: number;
  url: string;
  owned: boolean;
}

/**
 * Windows lets two processes bind the same loopback port, so a successful listen()
 * does not prove ownership: requests may still reach an older instance. Every bind is
 * therefore verified by reading /api/status back and comparing the reported pid.
 */
export async function startWebServer(preferredPort = getWebPort()): Promise<WebServerInfo> {
  for (let candidate = preferredPort; candidate <= preferredPort + 5; candidate += 1) {
    const stale = await describeSpokesAt(candidate);
    if (stale) {
      console.error(
        `[spokes] Retiring older Spokes instance on port ${candidate} (pid ${stale.pid}, v${stale.version})`,
      );
      await requestShutdown(candidate);
      await waitUntilPortIsQuiet(candidate);
    }

    let server: Server;
    try {
      server = await listenOnPort(candidate);
    } catch (err) {
      if (!isPortTaken(err)) throw err;
      console.error(`[spokes] Port ${candidate} is taken, trying ${candidate + 1}`);
      continue;
    }

    const owner = await describeSpokesAt(candidate);
    if (owner?.pid === process.pid) {
      const info = { port: candidate, url: `http://127.0.0.1:${candidate}`, owned: true };
      setSetting("web_url", info.url);
      return info;
    }

    await closeServer(server);
    console.error(
      `[spokes] Port ${candidate} is answered by another process${owner ? ` (pid ${owner.pid})` : ""}, trying ${candidate + 1}`,
    );
  }

  const fallback = await describeSpokesAt(preferredPort);
  if (fallback) {
    const info = { port: preferredPort, url: `http://127.0.0.1:${preferredPort}`, owned: false };
    setSetting("web_url", info.url);
    console.error(`[spokes] Using web UI of instance pid ${fallback.pid} at ${info.url}`);
    return info;
  }

  throw new Error(
    `No usable port for the Spokes web UI in range ${preferredPort}-${preferredPort + 5}. Set SPOKES_WEB_PORT.`,
  );
}

async function describeSpokesAt(port: number): Promise<{ pid: number; version: string } | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/status`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { app?: string; pid?: number; version?: string };
    if (data.app !== "spokes" || data.pid === undefined) return null;
    return { pid: data.pid, version: data.version ?? "unknown" };
  } catch {
    return null;
  }
}

async function requestShutdown(port: number): Promise<void> {
  try {
    await fetch(`http://127.0.0.1:${port}/api/shutdown`, {
      method: "POST",
      headers: { "x-spokes-secret": getInstanceSecret() },
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    // The instance may close the connection while exiting; the wait loop below decides.
  }
}

async function waitUntilPortIsQuiet(port: number, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (!(await describeSpokesAt(port))) return;
  }
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function isPortTaken(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && "code" in err && err.code === "EADDRINUSE");
}

async function listenOnPort(port: number): Promise<Server> {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use(express.static(path.join(packageRoot, "src/web/public"), { etag: false, maxAge: 0 }));

  app.get("/api/status", (_req, res) => {
    const repos = listRepos();
    res.json({
      app: "spokes",
      version: APP_VERSION,
      pid: process.pid,
      github_connected: Boolean(getGithubToken()),
      github_login: getSetting("github_login"),
      oauth_configured: Boolean(getGithubClientId()),
      sync_mode: getSetting("sync_mode") ?? "on_start",
      repo_count: repos.length,
      enabled_count: repos.filter((r) => r.enabled).length,
      indexed_ok: repos.filter((r) => r.sync_status === "ok").length,
      web_port: port,
    });
  });

  app.post("/api/shutdown", (req, res) => {
    if (req.get("x-spokes-secret") !== getInstanceSecret()) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    res.json({ ok: true, pid: process.pid });
    setTimeout(() => process.exit(0), 50);
  });

  app.post("/api/oauth/config", (req, res) => {
    const clientId = String(req.body?.client_id ?? "").trim();
    if (!clientId) {
      res.status(400).json({ error: "client_id is required" });
      return;
    }
    setGithubClientId(clientId);
    res.json({ ok: true });
  });

  app.post("/api/oauth/start", async (_req, res) => {
    try {
      res.json(await startGithubDeviceLogin());
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/api/oauth/poll/:loginId", async (req, res) => {
    try {
      res.json(await pollGithubDeviceLogin(req.params.loginId));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/oauth/disconnect", (_req, res) => {
    deleteSetting("github_token");
    deleteSetting("github_login");
    res.json({ ok: true });
  });

  app.post("/api/settings", (req, res) => {
    const syncMode = req.body?.sync_mode;
    if (syncMode && ["manual", "on_start", "hourly"].includes(syncMode)) {
      setSetting("sync_mode", syncMode);
    }
    res.json({
      ok: true,
      sync_mode: getSetting("sync_mode"),
    });
  });

  app.get("/api/repos", (_req, res) => {
    res.json({ repos: listRepos().map(repoToCard) });
  });

  app.post("/api/repos/:owner/:name/enabled", (req, res) => {
    const fullName = `${req.params.owner}/${req.params.name}`;
    const enabled = Boolean(req.body?.enabled);
    const ok = setRepoEnabled(fullName, enabled);
    if (!ok) {
      res.status(404).json({ error: "repo not found" });
      return;
    }
    res.json({ ok: true, full_name: fullName, enabled });
  });

  app.post("/api/sync", async (req, res) => {
    try {
      const result = await syncAllRepos({ deep: req.body?.deep !== false });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/tasks", (_req, res) => {
    const tasks = listTasks(100).map((t) => ({
      ...t,
      steps: listTaskSteps(t.id),
    }));
    res.json({ tasks });
  });

  app.get("/api/events", (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    let lastStepId = Number(req.query.after ?? 0);

    const sendLatest = () => {
      const step = getLatestTaskStep();
      if (!step || step.id <= lastStepId) return;
      lastStepId = step.id;
      res.write(`event: activity\n`);
      res.write(`id: ${step.id}\n`);
      res.write(`data: ${JSON.stringify({ step })}\n\n`);
    };

    // Tell the browser the stream is alive without forcing a graph refresh.
    res.write(`event: ready\ndata: ${JSON.stringify({ latest_step_id: getLatestTaskStep()?.id ?? 0 })}\n\n`);
    sendLatest();

    const activityTimer = setInterval(sendLatest, 750);
    const heartbeatTimer = setInterval(() => res.write(`: keepalive\n\n`), 15_000);

    req.on("close", () => {
      clearInterval(activityTimer);
      clearInterval(heartbeatTimer);
    });
  });

  app.get("/api/tasks/:id", (req, res) => {
    const tasks = listTasks(200);
    const task = tasks.find((t) => t.id === req.params.id);
    if (!task) {
      res.status(404).json({ error: "task not found" });
      return;
    }
    res.json({ task, steps: listTaskSteps(task.id) });
  });

  app.get("/api/tasks/:taskId/steps/:stepId/source", async (req, res) => {
    const stepId = Number(req.params.stepId);
    const step = listTaskSteps(req.params.taskId).find((item) => item.id === stepId);
    if (!step) {
      res.status(404).json({ error: "step not found" });
      return;
    }
    if (!step.repo_full_name || !step.path) {
      res.status(400).json({ error: "this step has no repository source" });
      return;
    }

    const token = getGithubToken();
    const repo = getRepoByFullName(step.repo_full_name);
    if (!token || !repo) {
      res.status(400).json({ error: "GitHub source is unavailable" });
      return;
    }

    try {
      const client = new GithubClient(token);
      const file = await client.getFileContent(repo.full_name, step.path, repo.default_branch);
      const lines = file.content.split(/\r?\n/);
      const detail = parseStepDetail(step.detail);
      const start = step.source_start_line ?? detail.start_line ?? 1;
      const requestedEnd = step.source_end_line ?? detail.end_line ?? Math.min(start + 119, lines.length);
      const end = Math.min(requestedEnd, start + 399, lines.length);
      const content = lines
        .slice(Math.max(0, start - 1), end)
        .map((line, index) => ({ line: start + index, text: line }));

      res.json({
        repo_full_name: repo.full_name,
        path: step.path,
        start_line: start,
        end_line: end,
        total_lines: lines.length,
        content,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.use("/api", (req, res) => {
    res.status(404).json({
      error: `Unknown Spokes endpoint ${req.method} ${req.originalUrl}. Restart Spokes so the server matches the UI.`,
    });
  });

  return new Promise<Server>((resolve, reject) => {
    const server = app.listen(port, "127.0.0.1", () => resolve(server));
    server.on("error", reject);
  });
}

function parseStepDetail(detail: string): { start_line?: number; end_line?: number } {
  try {
    const parsed = JSON.parse(detail) as { start_line?: number; end_line?: number };
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}
