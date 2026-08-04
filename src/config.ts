import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const APP_NAME = "spokes";
export const APP_VERSION = "0.2.0";
export const DEFAULT_WEB_PORT = 3847;

/**
 * Public GitHub OAuth App Client ID for the official Spokes distribution.
 * Device Flow only — never ship a client secret with the local app.
 * Override with SPOKES_GITHUB_CLIENT_ID if you fork and use your own OAuth App.
 */
export const DEFAULT_GITHUB_CLIENT_ID = "Ov23liNwS6P8EQ3hxViL";

export function getDataDir(): string {
  const override = process.env.SPOKES_DATA_DIR;
  if (override) return override;
  return path.join(os.homedir(), ".spokes");
}

export function ensureDataDir(): string {
  const dir = getDataDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, "cache"), { recursive: true });
  return dir;
}

export function getDbPath(): string {
  return path.join(getDataDir(), "spokes.db");
}

export function getWebUrl(): string {
  return `http://127.0.0.1:${getWebPort()}`;
}

export function getWebPort(): number {
  const raw = process.env.SPOKES_WEB_PORT;
  if (!raw) return DEFAULT_WEB_PORT;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_WEB_PORT;
}
