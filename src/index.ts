#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { APP_NAME, APP_VERSION, ensureDataDir, getWebUrl } from "./config.js";
import { getSetting } from "./db/index.js";
import { syncAllRepos } from "./github/sync.js";
import { createSpokesServer } from "./mcp/server.js";
import { startWebServer } from "./web/server.js";

async function maybeSyncOnStart(): Promise<void> {
  const mode = getSetting("sync_mode") ?? "on_start";
  if (mode === "manual") return;
  if (!getSetting("github_token")) {
    console.error(
      `[${APP_NAME}] GitHub is not connected — open ${getWebUrl()} and click Connect GitHub`,
    );
    return;
  }
  console.error(`[${APP_NAME}] Syncing repositories (${mode})…`);
  try {
    const result = await syncAllRepos({ deep: true });
    console.error(
      `[${APP_NAME}] Sync done: listed=${result.listed} indexed=${result.indexed} errors=${result.errors.length}`,
    );
  } catch (err) {
    console.error(`[${APP_NAME}] Sync failed:`, err);
  }
}

function startHourlySyncIfNeeded(): void {
  const mode = getSetting("sync_mode") ?? "on_start";
  if (mode !== "hourly") return;
  setInterval(() => {
    void syncAllRepos({ deep: true })
      .then((r) =>
        console.error(
          `[${APP_NAME}] Hourly sync: listed=${r.listed} indexed=${r.indexed} errors=${r.errors.length}`,
        ),
      )
      .catch((err) => console.error(`[${APP_NAME}] Hourly sync failed:`, err));
  }, 60 * 60 * 1000);
}

async function main(): Promise<void> {
  ensureDataDir();
  const webOnly = process.argv.includes("--web-only");

  try {
    const web = await startWebServer();
    console.error(`[${APP_NAME}] Web UI: ${web.url}${web.owned ? "" : " (served by another instance)"}`);
  } catch (err) {
    console.error(`[${APP_NAME}] Web UI failed to start:`, err);
  }

  await maybeSyncOnStart();
  startHourlySyncIfNeeded();

  if (webOnly) {
    console.error(`[${APP_NAME}] Running web-only mode (no MCP stdio)`);
    return;
  }

  const server = createSpokesServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[${APP_NAME}] MCP server v${APP_VERSION} on stdio`);
}

main().catch((err) => {
  console.error(`[${APP_NAME}] Fatal:`, err);
  process.exit(1);
});
