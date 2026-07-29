import {
  getGithubToken,
  listRepos,
  updateRepoCard,
  upsertRepo,
} from "../db/index.js";
import { buildTreeOverview, inferEntryPoints, inferTags, summarizeReadme } from "./cards.js";
import { GithubClient } from "./client.js";

export interface SyncResult {
  ok: boolean;
  user?: string;
  listed: number;
  indexed: number;
  errors: Array<{ repo: string; error: string }>;
}

export async function syncAllRepos(options?: {
  deep?: boolean;
  onlyFullNames?: string[];
}): Promise<SyncResult> {
  const token = getGithubToken();
  if (!token) {
    return {
      ok: false,
      listed: 0,
      indexed: 0,
      errors: [{ repo: "-", error: "GitHub is not connected" }],
    };
  }

  const client = new GithubClient(token);
  const errors: Array<{ repo: string; error: string }> = [];
  let userLogin = "";

  try {
    const user = await client.getAuthenticatedUser();
    userLogin = user.login;
  } catch (err) {
    return {
      ok: false,
      listed: 0,
      indexed: 0,
      errors: [{ repo: "-", error: err instanceof Error ? err.message : String(err) }],
    };
  }

  let repos = await client.listOwnedRepos();
  if (options?.onlyFullNames?.length) {
    const allow = new Set(options.onlyFullNames.map((n) => n.toLowerCase()));
    repos = repos.filter((r) => allow.has(r.full_name.toLowerCase()));
  }

  for (const repo of repos) {
    upsertRepo({
      id: repo.id,
      full_name: repo.full_name,
      name: repo.name,
      description: repo.description,
      html_url: repo.html_url,
      default_branch: repo.default_branch,
      language: repo.language,
      topics_json: JSON.stringify(repo.topics ?? []),
      private: repo.private ? 1 : 0,
      star_count: repo.stargazers_count,
      pushed_at: repo.pushed_at,
      sync_status: "pending",
      sync_error: null,
    });
  }

  const deep = options?.deep !== false;
  let indexed = 0;
  const local = listRepos();
  const wanted = new Set(repos.map((r) => r.full_name.toLowerCase()));

  for (const row of local) {
    if (!wanted.has(row.full_name.toLowerCase())) continue;
    if (!row.enabled) continue;
    if (!deep) continue;

    try {
      const [languages, readme, tree] = await Promise.all([
        client.getLanguages(row.full_name),
        client.getReadmeMarkdown(row.full_name),
        client.getTree(row.full_name, row.default_branch),
      ]);

      const treeOverview = buildTreeOverview(tree);
      const entryPoints = inferEntryPoints(tree);
      const tags = inferTags({
        description: row.description,
        readme,
        language: row.language,
        topics: JSON.parse(row.topics_json || "[]") as string[],
        treePaths: tree.map((t) => t.path),
      });

      updateRepoCard(row.full_name, {
        readme_summary: summarizeReadme(readme, row.description),
        tree_json: JSON.stringify(treeOverview),
        tags_json: JSON.stringify(tags),
        entry_points_json: JSON.stringify(entryPoints),
        languages_json: JSON.stringify(languages),
        sync_status: "ok",
        sync_error: null,
      });
      indexed += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push({ repo: row.full_name, error: message });
      updateRepoCard(row.full_name, {
        readme_summary: row.readme_summary ?? "Index failed",
        tree_json: row.tree_json || "[]",
        tags_json: row.tags_json || "[]",
        entry_points_json: row.entry_points_json || "[]",
        sync_status: "error",
        sync_error: message,
      });
    }
  }

  return {
    ok: errors.length === 0,
    user: userLogin,
    listed: repos.length,
    indexed,
    errors,
  };
}

export function searchRepoCards(query: string, limit = 10) {
  const q = query.toLowerCase().trim();
  const terms = q.split(/\s+/).filter(Boolean);
  const repos = listRepos(true);

  const scored = repos.map((repo) => {
    const cardText = [
      repo.full_name,
      repo.name,
      repo.description ?? "",
      repo.language ?? "",
      repo.readme_summary ?? "",
      repo.tags_json,
      repo.topics_json,
      repo.entry_points_json,
      repo.tree_json,
    ]
      .join("\n")
      .toLowerCase();

    let score = 0;
    for (const term of terms) {
      if (cardText.includes(term)) score += 3;
      if (repo.full_name.toLowerCase().includes(term)) score += 5;
      if ((repo.tags_json || "").toLowerCase().includes(term)) score += 4;
    }
    if (!terms.length) score = 1;
    return { repo, score };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.repo);
}
