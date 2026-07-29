#!/usr/bin/env node
import { APP_NAME, ensureDataDir } from "./config.js";
import { syncAllRepos } from "./github/sync.js";

ensureDataDir();

const result = await syncAllRepos({ deep: true });
console.error(
  `[${APP_NAME}] Resync: listed=${result.listed} indexed=${result.indexed} errors=${result.errors.length}`,
);
for (const err of result.errors) {
  console.error(`[${APP_NAME}] ${err.repo}: ${err.error}`);
}
process.exit(result.ok ? 0 : 1);
