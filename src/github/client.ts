export interface GithubRepo {
  id: number;
  name: string;
  full_name: string;
  description: string | null;
  html_url: string;
  default_branch: string;
  language: string | null;
  private: boolean;
  stargazers_count: number;
  pushed_at: string | null;
  topics?: string[];
}

export interface GithubTreeItem {
  path: string;
  mode: string;
  type: "blob" | "tree";
  sha: string;
  size?: number;
}

export class GithubClient {
  constructor(private readonly token: string) {}

  private async request<T>(urlPath: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`https://api.github.com${urlPath}`, {
      ...init,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "User-Agent": "spokes-mcp",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(init?.headers ?? {}),
      },
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`GitHub ${res.status} ${urlPath}: ${body.slice(0, 300)}`);
    }

    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  async getAuthenticatedUser(): Promise<{ login: string; id: number }> {
    return this.request("/user");
  }

  async listOwnedRepos(): Promise<GithubRepo[]> {
    const repos: GithubRepo[] = [];
    let page = 1;
    for (;;) {
      const batch = await this.request<GithubRepo[]>(
        `/user/repos?affiliation=owner&per_page=100&page=${page}&sort=updated`,
      );
      repos.push(...batch);
      if (batch.length < 100) break;
      page += 1;
      if (page > 20) break;
    }
    return repos;
  }

  async getLanguages(fullName: string): Promise<Record<string, number>> {
    return this.request(`/repos/${fullName}/languages`);
  }

  async getReadmeMarkdown(fullName: string): Promise<string | null> {
    try {
      const res = await fetch(`https://api.github.com/repos/${fullName}/readme`, {
        headers: {
          Accept: "application/vnd.github.raw+json",
          Authorization: `Bearer ${this.token}`,
          "User-Agent": "spokes-mcp",
          "X-GitHub-Api-Version": "2022-11-28",
        },
      });
      if (res.status === 404) return null;
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`GitHub ${res.status} readme: ${body.slice(0, 200)}`);
      }
      return await res.text();
    } catch (err) {
      if (err instanceof Error && err.message.includes("404")) return null;
      throw err;
    }
  }

  async getTree(fullName: string, branch: string): Promise<GithubTreeItem[]> {
    const data = await this.request<{ tree: GithubTreeItem[]; truncated: boolean }>(
      `/repos/${fullName}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    );
    return data.tree ?? [];
  }

  async getFileContent(fullName: string, filePath: string, ref?: string): Promise<{
    path: string;
    content: string;
    sha: string;
    size: number;
  }> {
    const q = ref ? `?ref=${encodeURIComponent(ref)}` : "";
    const data = await this.request<{
      path: string;
      sha: string;
      size: number;
      encoding: string;
      content?: string;
      download_url?: string | null;
      type: string;
    }>(`/repos/${fullName}/contents/${filePath.split("/").map(encodeURIComponent).join("/")}${q}`);

    if (data.type !== "file") {
      throw new Error(`Not a file: ${filePath}`);
    }

    let content = "";
    if (data.encoding === "base64" && data.content) {
      content = Buffer.from(data.content.replace(/\n/g, ""), "base64").toString("utf8");
    } else if (data.download_url) {
      const res = await fetch(data.download_url, {
        headers: {
          Authorization: `Bearer ${this.token}`,
          "User-Agent": "spokes-mcp",
        },
      });
      if (!res.ok) throw new Error(`Failed to download ${filePath}`);
      content = await res.text();
    }

    return { path: data.path, content, sha: data.sha, size: data.size };
  }

  async searchCode(fullName: string, query: string): Promise<
    Array<{ path: string; html_url: string; name: string }>
  > {
    const q = `${query} repo:${fullName}`;
    const data = await this.request<{
      items: Array<{ path: string; html_url: string; name: string }>;
    }>(`/search/code?q=${encodeURIComponent(q)}&per_page=20`);
    return data.items ?? [];
  }
}
