import type { GithubTreeItem } from "./client.js";

const TAG_RULES: Array<{ tag: string; patterns: RegExp[] }> = [
  { tag: "auth", patterns: [/auth/i, /login/i, /oauth/i, /jwt/i, /session/i] },
  { tag: "api", patterns: [/api/i, /route/i, /endpoint/i, /swagger/i, /openapi/i] },
  { tag: "ui", patterns: [/component/i, /frontend/i, /react/i, /vue/i, /css/i, /ui/i] },
  { tag: "bot", patterns: [/bot/i, /telegram/i, /discord/i, /slack/i] },
  { tag: "music", patterns: [/music/i, /audio/i, /playlist/i, /spotify/i, /track/i] },
  { tag: "db", patterns: [/sql/i, /prisma/i, /mongo/i, /database/i, /drizzle/i] },
  { tag: "cli", patterns: [/cli/i, /commander/i, /yargs/i, /bin\//i] },
  { tag: "mcp", patterns: [/mcp/i, /modelcontextprotocol/i] },
  { tag: "ai", patterns: [/openai/i, /llm/i, /embedding/i, /agent/i, /prompt/i] },
  { tag: "game", patterns: [/game/i, /unity/i, /phaser/i] },
  { tag: "mobile", patterns: [/android/i, /ios/i, /flutter/i, /react-native/i] },
  { tag: "devops", patterns: [/docker/i, /kubernetes/i, /ci/i, /github\/workflows/i] },
];

export function summarizeReadme(readme: string | null, description: string | null): string {
  const bits: string[] = [];
  if (description?.trim()) bits.push(description.trim());

  const prose = readmeToProse(readme);
  if (prose) {
    const sentences = prose.split(/(?<=[.!?])\s+/).slice(0, 3).join(" ");
    bits.push((sentences || prose).slice(0, 400));
  } else if (!bits.length) {
    const firstLine = readmeToProse(readme, { requireProse: false });
    if (firstLine) bits.push(firstLine.slice(0, 200));
  }

  const summary = bits.join(" — ").slice(0, 600);
  return summary || "No description available.";
}

/** READMEs mix Markdown, raw HTML and badge walls; keep only readable prose. */
function readmeToProse(readme: string | null, options?: { requireProse?: boolean }): string {
  if (!readme?.trim()) return "";

  const withoutMarkup = readme
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/~~~[\s\S]*?~~~/g, " ")
    .replace(/^\s*(?:---|===)\s*$/gm, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^<>]*>/g, " ")
    .replace(/<[^\s>]+(?:\s+[^<>]*)?/g, " ")
    .replace(/&[a-z]+;/gi, " ");

  const lines = withoutMarkup
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*[#>*\-+]+\s*/, "")
        .replace(/[*_`|]/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((line) => (options?.requireProse === false ? line.length > 2 : isProseLine(line)));

  return lines.join(" ").replace(/\s+/g, " ").trim();
}

function isProseLine(line: string): boolean {
  if (line.length < 12) return false;
  if (!/[a-zA-Zа-яА-Я]{3}/.test(line)) return false;
  if (/^(https?:\/\/|shields\.io|img\.shields)/i.test(line)) return false;
  if (/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\s\p{P}]+$/u.test(line)) return false;
  const wordCount = line.split(/\s+/).filter((w) => w.length > 1).length;
  return wordCount >= 3;
}

export function buildTreeOverview(tree: GithubTreeItem[]): Array<{
  path: string;
  type: "blob" | "tree";
}> {
  const top = tree
    .filter((t) => !t.path.includes("/") && !t.path.startsWith("."))
    .slice(0, 40)
    .map((t) => ({ path: t.path, type: t.type }));

  const interestingDirs = tree
    .filter((t) => t.type === "tree")
    .map((t) => t.path)
    .filter((p) =>
      /^(src|app|lib|api|server|client|packages|apps|components|services|bot|core|internal)(\/|$)/i.test(
        p,
      ),
    )
    .filter((p) => p.split("/").length <= 2)
    .slice(0, 30)
    .map((path) => ({ path, type: "tree" as const }));

  const seen = new Set<string>();
  const out: Array<{ path: string; type: "blob" | "tree" }> = [];
  for (const item of [...top, ...interestingDirs]) {
    if (seen.has(item.path)) continue;
    seen.add(item.path);
    out.push(item);
  }
  return out;
}

export function inferTags(input: {
  description: string | null;
  readme: string | null;
  language: string | null;
  topics: string[];
  treePaths: string[];
}): string[] {
  const haystack = [
    input.description ?? "",
    input.readme ?? "",
    input.language ?? "",
    input.topics.join(" "),
    input.treePaths.join(" "),
  ].join("\n");

  const tags = new Set<string>(input.topics.map((t) => t.toLowerCase()));
  for (const rule of TAG_RULES) {
    if (rule.patterns.some((re) => re.test(haystack))) tags.add(rule.tag);
  }
  if (input.language) tags.add(input.language.toLowerCase());
  return [...tags].slice(0, 20);
}

export function inferEntryPoints(tree: GithubTreeItem[]): Array<{
  path: string;
  note: string;
}> {
  const blobs = tree.filter((t) => t.type === "blob").map((t) => t.path);
  const candidates: Array<{ path: string; note: string; score: number }> = [];

  const prefer = [
    { re: /^README\.md$/i, note: "Project readme", score: 100 },
    { re: /^package\.json$/i, note: "Node package manifest", score: 95 },
    { re: /^pyproject\.toml$/i, note: "Python project manifest", score: 95 },
    { re: /^Cargo\.toml$/i, note: "Rust crate manifest", score: 95 },
    { re: /^go\.mod$/i, note: "Go module", score: 95 },
    { re: /^(src|app)\/(index|main|app)\.(ts|tsx|js|jsx|py|go)$/i, note: "Main entry", score: 90 },
    { re: /^(index|main|app)\.(ts|tsx|js|jsx|py)$/i, note: "Root entry", score: 85 },
    { re: /^src\/.*routes?.*\.(ts|js)$/i, note: "Routes", score: 70 },
    { re: /^src\/.*auth.*\.(ts|js|py)$/i, note: "Auth-related module", score: 70 },
    { re: /^src\/.*api.*\.(ts|js|py)$/i, note: "API-related module", score: 65 },
    { re: /^docker-compose\.ya?ml$/i, note: "Compose stack", score: 60 },
    { re: /^\.github\/workflows\//i, note: "CI workflow", score: 40 },
  ];

  for (const path of blobs) {
    for (const rule of prefer) {
      if (rule.re.test(path)) {
        candidates.push({ path, note: rule.note, score: rule.score });
        break;
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const out: Array<{ path: string; note: string }> = [];
  for (const c of candidates) {
    if (seen.has(c.path)) continue;
    seen.add(c.path);
    out.push({ path: c.path, note: c.note });
    if (out.length >= 15) break;
  }
  return out;
}
