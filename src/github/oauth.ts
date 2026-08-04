import { randomUUID } from "node:crypto";
import { DEFAULT_GITHUB_CLIENT_ID } from "../config.js";
import { getSetting, setGithubToken, setSetting } from "../db/index.js";
import { GithubClient } from "./client.js";

interface DeviceSession {
  deviceCode: string;
  interval: number;
  expiresAt: number;
  nextPollAt: number;
}

export interface DeviceLogin {
  login_id: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

const sessions = new Map<string, DeviceSession>();

export function getGithubClientId(): string | null {
  const fromEnv = process.env.SPOKES_GITHUB_CLIENT_ID?.trim();
  if (fromEnv) return fromEnv;
  const fromDb = getSetting("github_client_id")?.trim();
  if (fromDb) return fromDb;
  // Official distribution ships a public Device-Flow Client ID so end users
  // only click "Connect GitHub" — no developer OAuth setup required.
  return DEFAULT_GITHUB_CLIENT_ID;
}

export function setGithubClientId(clientId: string): void {
  setSetting("github_client_id", clientId.trim());
}

export async function startGithubDeviceLogin(): Promise<DeviceLogin> {
  const clientId = getGithubClientId();
  if (!clientId) {
    throw new Error(
      "GitHub OAuth Client ID is not configured. Set SPOKES_GITHUB_CLIENT_ID or save it in Spokes setup.",
    );
  }

  const response = await fetch("https://github.com/login/device/code", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "spokes-mcp",
    },
    body: new URLSearchParams({
      client_id: clientId,
      scope: "repo read:user",
    }),
  });
  const data = (await response.json()) as {
    device_code?: string;
    user_code?: string;
    verification_uri?: string;
    expires_in?: number;
    interval?: number;
    error?: string;
    error_description?: string;
  };

  if (!response.ok || !data.device_code || !data.user_code || !data.verification_uri) {
    throw new Error(data.error_description || data.error || `GitHub OAuth failed (${response.status})`);
  }

  const loginId = randomUUID();
  const interval = Math.max(data.interval ?? 5, 5);
  sessions.set(loginId, {
    deviceCode: data.device_code,
    interval,
    expiresAt: Date.now() + (data.expires_in ?? 900) * 1000,
    nextPollAt: Date.now(),
  });

  return {
    login_id: loginId,
    user_code: data.user_code,
    verification_uri: data.verification_uri,
    expires_in: data.expires_in ?? 900,
    interval,
  };
}

export async function pollGithubDeviceLogin(loginId: string): Promise<
  | { status: "pending"; retry_after: number }
  | { status: "connected"; login: string }
  | { status: "expired" | "denied"; message: string }
> {
  const session = sessions.get(loginId);
  if (!session || Date.now() >= session.expiresAt) {
    sessions.delete(loginId);
    return { status: "expired", message: "The GitHub login code expired. Start again." };
  }

  if (Date.now() < session.nextPollAt) {
    return {
      status: "pending",
      retry_after: Math.ceil((session.nextPollAt - Date.now()) / 1000),
    };
  }
  session.nextPollAt = Date.now() + session.interval * 1000;

  const clientId = getGithubClientId();
  if (!clientId) throw new Error("GitHub OAuth Client ID is not configured.");

  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "spokes-mcp",
    },
    body: new URLSearchParams({
      client_id: clientId,
      device_code: session.deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    }),
  });
  const data = (await response.json()) as {
    access_token?: string;
    error?: string;
    error_description?: string;
    interval?: number;
  };

  if (data.access_token) {
    const client = new GithubClient(data.access_token);
    const user = await client.getAuthenticatedUser();
    setGithubToken(data.access_token);
    setSetting("github_login", user.login);
    sessions.delete(loginId);
    return { status: "connected", login: user.login };
  }

  if (data.error === "authorization_pending") {
    return { status: "pending", retry_after: session.interval };
  }
  if (data.error === "slow_down") {
    session.interval += 5;
    session.nextPollAt = Date.now() + session.interval * 1000;
    return { status: "pending", retry_after: session.interval };
  }
  if (data.error === "access_denied") {
    sessions.delete(loginId);
    return { status: "denied", message: "GitHub access was denied." };
  }
  if (data.error === "expired_token") {
    sessions.delete(loginId);
    return { status: "expired", message: "The GitHub login code expired. Start again." };
  }

  throw new Error(data.error_description || data.error || `GitHub OAuth failed (${response.status})`);
}
