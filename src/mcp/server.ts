import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { APP_NAME, APP_VERSION, getWebUrl } from "../config.js";
import {
  addTaskStep,
  createTask,
  getGithubToken,
  getRepoByFullName,
  getSetting,
  getTask,
  listRepos,
  listTaskSteps,
  repoToCard,
} from "../db/index.js";
import { GithubClient } from "../github/client.js";
import { searchRepoCards } from "../github/sync.js";

function text(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: typeof data === "string" ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

function requireToken(): string {
  const token = getGithubToken();
  if (!token) {
    throw new Error(
      `GitHub is not connected. Open the Spokes web UI (${getSetting("web_url") ?? getWebUrl()}), click Connect GitHub, and approve access.`,
    );
  }
  return token;
}

export function createSpokesServer(): McpServer {
  const server = new McpServer({
    name: APP_NAME,
    version: APP_VERSION,
  });

  server.tool(
    "list_repos",
    "List GitHub repositories known to Spokes with brief memory cards. Use enabled_only=true for repos available for reuse.",
    {
      enabled_only: z.boolean().optional().default(true),
    },
    async ({ enabled_only }) => {
      const repos = listRepos(enabled_only).map(repoToCard);
      return text({ count: repos.length, repos });
    },
  );

  server.tool(
    "search_repos",
    "Search Spokes memory for repositories that may contain reusable code/logic for a task. Call this BEFORE inventing new solutions.",
    {
      query: z.string().describe("Task description or keywords, e.g. 'music picker playlist ui'"),
      limit: z.number().int().min(1).max(20).optional().default(8),
      task_id: z.string().optional().describe("Active Spokes task id for audit journaling"),
    },
    async ({ query, limit, task_id }) => {
      const repos = searchRepoCards(query, limit).map(repoToCard);
      if (task_id) {
        addTaskStep({
          task_id,
          action: "search_repos",
          detail: JSON.stringify({ query, matches: repos.map((r) => r.full_name) }),
        });
      }
      return text({
        query,
        match_count: repos.length,
        guidance:
          repos.length > 0
            ? "Candidates found. Inspect cards, then use list_tree/get_file/search_in_repo to pull reusable pieces. Log each reuse with log_step."
            : "No strong matches. Proceed without Spokes reuse.",
        repos,
      });
    },
  );

  server.tool(
    "get_repo_card",
    "Get the full brief memory card for one repository (summary, tags, tree overview, entry points).",
    {
      full_name: z.string().describe("owner/repo"),
      task_id: z.string().optional(),
    },
    async ({ full_name, task_id }) => {
      const repo = getRepoByFullName(full_name);
      if (!repo) return text({ error: `Unknown repo: ${full_name}. Run sync from the web UI first.` });
      if (task_id) {
        addTaskStep({
          task_id,
          action: "get_repo_card",
          repo_full_name: repo.full_name,
          detail: "Fetched repo card",
        });
      }
      return text(repoToCard(repo));
    },
  );

  server.tool(
    "list_tree",
    "List files/folders under a path in a repository (from GitHub). Useful to navigate before get_file.",
    {
      full_name: z.string(),
      path: z.string().optional().default("").describe("Directory path, empty for repo root"),
      ref: z.string().optional().describe("Branch or commit; defaults to default branch"),
      task_id: z.string().optional(),
    },
    async ({ full_name, path, ref, task_id }) => {
      const repo = getRepoByFullName(full_name);
      if (!repo) return text({ error: `Unknown repo: ${full_name}` });
      const client = new GithubClient(requireToken());
      const branch = ref || repo.default_branch;
      const tree = await client.getTree(repo.full_name, branch);
      const prefix = path ? path.replace(/\/$/, "") + "/" : "";
      const items = tree
        .filter((t) => {
          if (!prefix) return !t.path.includes("/");
          if (!t.path.startsWith(prefix)) return false;
          const rest = t.path.slice(prefix.length);
          return rest.length > 0 && !rest.includes("/");
        })
        .map((t) => ({ path: t.path, type: t.type, size: t.size ?? null }))
        .slice(0, 200);

      if (task_id) {
        addTaskStep({
          task_id,
          action: "list_tree",
          repo_full_name: repo.full_name,
          path: path || "/",
          detail: JSON.stringify({ count: items.length, ref: branch }),
        });
      }

      return text({ full_name: repo.full_name, ref: branch, path: path || "/", items });
    },
  );

  server.tool(
    "get_file",
    "Fetch file contents from a GitHub repository. Optionally return only a line range to keep context small.",
    {
      full_name: z.string(),
      path: z.string(),
      ref: z.string().optional(),
      start_line: z.number().int().min(1).optional(),
      end_line: z.number().int().min(1).optional(),
      task_id: z.string().optional(),
      why: z.string().optional().describe("Why this file helps the current task (stored in journal)"),
    },
    async ({ full_name, path, ref, start_line, end_line, task_id, why }) => {
      const repo = getRepoByFullName(full_name);
      if (!repo) return text({ error: `Unknown repo: ${full_name}` });
      const client = new GithubClient(requireToken());
      const file = await client.getFileContent(repo.full_name, path, ref || repo.default_branch);
      const lines = file.content.split(/\r?\n/);
      const start = start_line ?? 1;
      const end = end_line ?? lines.length;
      const slice = lines.slice(Math.max(0, start - 1), end);
      const content = slice.map((line, i) => `${start + i}| ${line}`).join("\n");

      if (task_id) {
        addTaskStep({
          task_id,
          action: "get_file",
          repo_full_name: repo.full_name,
          path,
          source_start_line: start,
          source_end_line: Math.min(end, lines.length),
          detail: JSON.stringify({
            why: why ?? null,
            start_line: start,
            end_line: Math.min(end, lines.length),
            bytes: file.size,
          }),
        });
      }

      return text({
        full_name: repo.full_name,
        path: file.path,
        start_line: start,
        end_line: Math.min(end, lines.length),
        total_lines: lines.length,
        content,
      });
    },
  );

  server.tool(
    "search_in_repo",
    "Search code inside one repository via GitHub code search.",
    {
      full_name: z.string(),
      query: z.string(),
      task_id: z.string().optional(),
    },
    async ({ full_name, query, task_id }) => {
      const repo = getRepoByFullName(full_name);
      if (!repo) return text({ error: `Unknown repo: ${full_name}` });
      const client = new GithubClient(requireToken());
      const items = await client.searchCode(repo.full_name, query);
      if (task_id) {
        addTaskStep({
          task_id,
          action: "search_in_repo",
          repo_full_name: repo.full_name,
          detail: JSON.stringify({ query, hits: items.map((i) => i.path) }),
        });
      }
      return text({ full_name: repo.full_name, query, items });
    },
  );

  server.tool(
    "start_task",
    "Open a Spokes audit task for the current user request. Call this first, then pass task_id to other tools and log_step.",
    {
      description: z.string().describe("The user task in one short paragraph"),
    },
    async ({ description }) => {
      const id = randomUUID();
      const task = createTask(id, description);
      addTaskStep({
        task_id: id,
        action: "start_task",
        detail: description,
      });
      return text({
        task_id: task.id,
        status: task.status,
        message: "Task opened. Pass task_id to search/get tools and call log_step for each reuse decision.",
      });
    },
  );

  server.tool(
    "log_step",
    "Record one agent action for the active task. For code reuse, include the source repo/path/line range and target path/line range so the Reuse flow can show exactly what moved where.",
    {
      task_id: z.string(),
      action: z
        .string()
        .describe("Short action label, e.g. reuse_module, adapt_ui, skip_no_match"),
      repo_full_name: z.string().optional(),
      path: z.string().optional().describe("Source path inside repo"),
      source_start_line: z.number().int().min(1).optional(),
      source_end_line: z.number().int().min(1).optional(),
      target_path: z.string().optional().describe("Destination path in the active project"),
      target_start_line: z.number().int().min(1).optional(),
      target_end_line: z.number().int().min(1).optional(),
      detail: z.string().describe("What was taken/adapted and how it helps the task"),
    },
    async ({
      task_id,
      action,
      repo_full_name,
      path,
      source_start_line,
      source_end_line,
      target_path,
      target_start_line,
      target_end_line,
      detail,
    }) => {
      if (!getTask(task_id)) return text({ error: `Unknown task_id: ${task_id}` });
      const step = addTaskStep({
        task_id,
        action,
        repo_full_name,
        path,
        source_start_line,
        source_end_line,
        target_path,
        target_start_line,
        target_end_line,
        detail,
      });
      return text({ ok: true, step });
    },
  );

  server.tool(
    "get_task_journal",
    "Read the step-by-step journal for a Spokes task (what was searched/fetched/reused).",
    {
      task_id: z.string(),
    },
    async ({ task_id }) => {
      const task = getTask(task_id);
      if (!task) return text({ error: `Unknown task_id: ${task_id}` });
      const steps = listTaskSteps(task_id);
      return text({ task, steps });
    },
  );

  return server;
}
