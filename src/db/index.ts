import { randomBytes } from "node:crypto";
import Database from "better-sqlite3";
import { ensureDataDir, getDbPath } from "../config.js";

export type SyncMode = "manual" | "on_start" | "hourly";

export interface RepoRow {
  id: number;
  full_name: string;
  name: string;
  description: string | null;
  html_url: string;
  default_branch: string;
  language: string | null;
  languages_json: string;
  topics_json: string;
  private: number;
  enabled: number;
  star_count: number;
  pushed_at: string | null;
  readme_summary: string | null;
  tree_json: string;
  tags_json: string;
  entry_points_json: string;
  indexed_at: string | null;
  sync_status: string;
  sync_error: string | null;
}

export interface TaskRow {
  id: string;
  description: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface TaskStepRow {
  id: number;
  task_id: string;
  step_index: number;
  action: string;
  repo_full_name: string | null;
  path: string | null;
  source_start_line: number | null;
  source_end_line: number | null;
  target_path: string | null;
  target_start_line: number | null;
  target_end_line: number | null;
  detail: string;
  created_at: string;
}

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (db) return db;
  ensureDataDir();
  db = new Database(getDbPath());
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}

function migrate(database: Database.Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS repos (
      id INTEGER PRIMARY KEY,
      full_name TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT,
      html_url TEXT NOT NULL,
      default_branch TEXT NOT NULL DEFAULT 'main',
      language TEXT,
      languages_json TEXT NOT NULL DEFAULT '{}',
      topics_json TEXT NOT NULL DEFAULT '[]',
      private INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      star_count INTEGER NOT NULL DEFAULT 0,
      pushed_at TEXT,
      readme_summary TEXT,
      tree_json TEXT NOT NULL DEFAULT '[]',
      tags_json TEXT NOT NULL DEFAULT '[]',
      entry_points_json TEXT NOT NULL DEFAULT '[]',
      indexed_at TEXT,
      sync_status TEXT NOT NULL DEFAULT 'pending',
      sync_error TEXT
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_steps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      step_index INTEGER NOT NULL,
      action TEXT NOT NULL,
      repo_full_name TEXT,
      path TEXT,
      source_start_line INTEGER,
      source_end_line INTEGER,
      target_path TEXT,
      target_start_line INTEGER,
      target_end_line INTEGER,
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_repos_enabled ON repos(enabled);
    CREATE INDEX IF NOT EXISTS idx_task_steps_task ON task_steps(task_id);
  `);

  // Existing installations predate structured source/target locations.
  ensureColumn(database, "task_steps", "source_start_line", "INTEGER");
  ensureColumn(database, "task_steps", "source_end_line", "INTEGER");
  ensureColumn(database, "task_steps", "target_path", "TEXT");
  ensureColumn(database, "task_steps", "target_start_line", "INTEGER");
  ensureColumn(database, "task_steps", "target_end_line", "INTEGER");

  if (!getSetting("sync_mode")) {
    setSetting("sync_mode", "on_start");
  }
  if (!getSetting("web_port")) {
    setSetting("web_port", String(3847));
  }
}

function ensureColumn(
  database: Database.Database,
  table: string,
  column: string,
  definition: string,
): void {
  const columns = database.pragma(`table_info(${table})`) as Array<{ name: string }>;
  if (!columns.some((item) => item.name === column)) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function getSetting(key: string): string | null {
  const row = getDb()
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string): void {
  getDb()
    .prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run(key, value);
}

export function deleteSetting(key: string): void {
  getDb().prepare("DELETE FROM settings WHERE key = ?").run(key);
}

/** Shared secret between local Spokes instances, so only Spokes can retire a running instance. */
export function getInstanceSecret(): string {
  const existing = getSetting("instance_secret");
  if (existing) return existing;
  const secret = randomBytes(24).toString("hex");
  setSetting("instance_secret", secret);
  return secret;
}

export function getGithubToken(): string | null {
  return getSetting("github_token");
}

export function setGithubToken(token: string): void {
  setSetting("github_token", token.trim());
}

export function maskToken(token: string | null): string | null {
  if (!token) return null;
  if (token.length <= 8) return "********";
  return `${token.slice(0, 4)}…${token.slice(-4)}`;
}

export function listRepos(enabledOnly = false): RepoRow[] {
  const sql = enabledOnly
    ? "SELECT * FROM repos WHERE enabled = 1 ORDER BY full_name"
    : "SELECT * FROM repos ORDER BY full_name";
  return getDb().prepare(sql).all() as RepoRow[];
}

export function getRepoByFullName(fullName: string): RepoRow | undefined {
  return getDb()
    .prepare("SELECT * FROM repos WHERE full_name = ? COLLATE NOCASE")
    .get(fullName) as RepoRow | undefined;
}

export function upsertRepo(repo: Partial<RepoRow> & Pick<RepoRow, "id" | "full_name" | "name" | "html_url">): void {
  getDb()
    .prepare(
      `INSERT INTO repos (
        id, full_name, name, description, html_url, default_branch, language,
        languages_json, topics_json, private, enabled, star_count, pushed_at,
        readme_summary, tree_json, tags_json, entry_points_json, indexed_at,
        sync_status, sync_error
      ) VALUES (
        @id, @full_name, @name, @description, @html_url, @default_branch, @language,
        @languages_json, @topics_json, @private, COALESCE((SELECT enabled FROM repos WHERE id = @id), 1),
        @star_count, @pushed_at, @readme_summary, @tree_json, @tags_json, @entry_points_json,
        @indexed_at, @sync_status, @sync_error
      )
      ON CONFLICT(id) DO UPDATE SET
        full_name = excluded.full_name,
        name = excluded.name,
        description = excluded.description,
        html_url = excluded.html_url,
        default_branch = excluded.default_branch,
        language = excluded.language,
        languages_json = excluded.languages_json,
        topics_json = excluded.topics_json,
        private = excluded.private,
        star_count = excluded.star_count,
        pushed_at = excluded.pushed_at,
        readme_summary = COALESCE(excluded.readme_summary, repos.readme_summary),
        tree_json = COALESCE(NULLIF(excluded.tree_json, '[]'), repos.tree_json),
        tags_json = COALESCE(NULLIF(excluded.tags_json, '[]'), repos.tags_json),
        entry_points_json = COALESCE(NULLIF(excluded.entry_points_json, '[]'), repos.entry_points_json),
        indexed_at = COALESCE(excluded.indexed_at, repos.indexed_at),
        sync_status = excluded.sync_status,
        sync_error = excluded.sync_error`,
    )
    .run({
      id: repo.id,
      full_name: repo.full_name,
      name: repo.name,
      description: repo.description ?? null,
      html_url: repo.html_url,
      default_branch: repo.default_branch ?? "main",
      language: repo.language ?? null,
      languages_json: repo.languages_json ?? "{}",
      topics_json: repo.topics_json ?? "[]",
      private: repo.private ?? 0,
      star_count: repo.star_count ?? 0,
      pushed_at: repo.pushed_at ?? null,
      readme_summary: repo.readme_summary ?? null,
      tree_json: repo.tree_json ?? "[]",
      tags_json: repo.tags_json ?? "[]",
      entry_points_json: repo.entry_points_json ?? "[]",
      indexed_at: repo.indexed_at ?? null,
      sync_status: repo.sync_status ?? "pending",
      sync_error: repo.sync_error ?? null,
    });
}

export function setRepoEnabled(fullName: string, enabled: boolean): boolean {
  const result = getDb()
    .prepare("UPDATE repos SET enabled = ? WHERE full_name = ? COLLATE NOCASE")
    .run(enabled ? 1 : 0, fullName);
  return result.changes > 0;
}

export function updateRepoCard(
  fullName: string,
  card: {
    readme_summary: string;
    tree_json: string;
    tags_json: string;
    entry_points_json: string;
    languages_json?: string;
    sync_status: string;
    sync_error?: string | null;
  },
): void {
  getDb()
    .prepare(
      `UPDATE repos SET
        readme_summary = @readme_summary,
        tree_json = @tree_json,
        tags_json = @tags_json,
        entry_points_json = @entry_points_json,
        languages_json = COALESCE(@languages_json, languages_json),
        indexed_at = @indexed_at,
        sync_status = @sync_status,
        sync_error = @sync_error
      WHERE full_name = @full_name COLLATE NOCASE`,
    )
    .run({
      full_name: fullName,
      readme_summary: card.readme_summary,
      tree_json: card.tree_json,
      tags_json: card.tags_json,
      entry_points_json: card.entry_points_json,
      languages_json: card.languages_json ?? null,
      indexed_at: new Date().toISOString(),
      sync_status: card.sync_status,
      sync_error: card.sync_error ?? null,
    });
}

export function createTask(id: string, description: string): TaskRow {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO tasks (id, description, status, created_at, updated_at)
       VALUES (?, ?, 'open', ?, ?)`,
    )
    .run(id, description, now, now);
  return getDb().prepare("SELECT * FROM tasks WHERE id = ?").get(id) as TaskRow;
}

export function getTask(id: string): TaskRow | undefined {
  return getDb().prepare("SELECT * FROM tasks WHERE id = ?").get(id) as TaskRow | undefined;
}

export function listTasks(limit = 50): TaskRow[] {
  return getDb()
    .prepare("SELECT * FROM tasks ORDER BY updated_at DESC LIMIT ?")
    .all(limit) as TaskRow[];
}

export function getLatestTaskStep(): TaskStepRow | undefined {
  return getDb()
    .prepare("SELECT * FROM task_steps ORDER BY id DESC LIMIT 1")
    .get() as TaskStepRow | undefined;
}

export function addTaskStep(input: {
  task_id: string;
  action: string;
  repo_full_name?: string | null;
  path?: string | null;
  source_start_line?: number | null;
  source_end_line?: number | null;
  target_path?: string | null;
  target_start_line?: number | null;
  target_end_line?: number | null;
  detail?: string;
}): TaskStepRow {
  const task = getTask(input.task_id);
  if (!task) throw new Error(`Unknown task_id: ${input.task_id}`);

  const max = getDb()
    .prepare("SELECT COALESCE(MAX(step_index), 0) AS m FROM task_steps WHERE task_id = ?")
    .get(input.task_id) as { m: number };

  const now = new Date().toISOString();
  const stepIndex = max.m + 1;
  const result = getDb()
    .prepare(
      `INSERT INTO task_steps (
        task_id, step_index, action, repo_full_name, path,
        source_start_line, source_end_line, target_path, target_start_line, target_end_line,
        detail, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.task_id,
      stepIndex,
      input.action,
      input.repo_full_name ?? null,
      input.path ?? null,
      input.source_start_line ?? null,
      input.source_end_line ?? null,
      input.target_path ?? null,
      input.target_start_line ?? null,
      input.target_end_line ?? null,
      input.detail ?? "",
      now,
    );

  getDb()
    .prepare("UPDATE tasks SET updated_at = ? WHERE id = ?")
    .run(now, input.task_id);

  return getDb()
    .prepare("SELECT * FROM task_steps WHERE id = ?")
    .get(result.lastInsertRowid) as TaskStepRow;
}

export function listTaskSteps(taskId: string): TaskStepRow[] {
  return getDb()
    .prepare("SELECT * FROM task_steps WHERE task_id = ? ORDER BY step_index ASC")
    .all(taskId) as TaskStepRow[];
}

export function closeTask(taskId: string): void {
  getDb()
    .prepare("UPDATE tasks SET status = 'done', updated_at = ? WHERE id = ?")
    .run(new Date().toISOString(), taskId);
}

export function repoToCard(repo: RepoRow) {
  return {
    full_name: repo.full_name,
    name: repo.name,
    description: repo.description,
    html_url: repo.html_url,
    default_branch: repo.default_branch,
    language: repo.language,
    languages: safeJson(repo.languages_json, {}),
    topics: safeJson(repo.topics_json, [] as string[]),
    private: Boolean(repo.private),
    enabled: Boolean(repo.enabled),
    star_count: repo.star_count,
    pushed_at: repo.pushed_at,
    readme_summary: repo.readme_summary,
    tree: safeJson(repo.tree_json, [] as unknown[]),
    tags: safeJson(repo.tags_json, [] as string[]),
    entry_points: safeJson(repo.entry_points_json, [] as unknown[]),
    indexed_at: repo.indexed_at,
    sync_status: repo.sync_status,
    sync_error: repo.sync_error,
  };
}

function safeJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
