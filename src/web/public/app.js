async function api(path, options) {
  const res = await fetch(path, {
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const body = await res.text();

  let data;
  try {
    data = JSON.parse(body);
  } catch {
    throw new Error(
      `${path} returned ${res.status} ${res.statusText || "non-JSON response"}. ` +
        "This usually means an older Spokes server is still running — restart it in Cursor and reload this page.",
    );
  }

  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function el(id) {
  return document.getElementById(id);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatTime(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

/* ---------- Tabs ---------- */

el("tabs").addEventListener("click", (event) => {
  const tab = event.target.closest(".tab");
  if (!tab) return;
  showView(tab.dataset.view);
});

function showView(name) {
  for (const tab of document.querySelectorAll(".tab")) {
    tab.classList.toggle("is-active", tab.dataset.view === name);
  }
  for (const view of document.querySelectorAll(".view")) {
    view.classList.toggle("is-active", view.dataset.view === name);
  }
  location.hash = name;
}

/* ---------- Status ---------- */

async function refreshStatus() {
  const s = await api("/api/status");

  setPill(
    "pill-github",
    s.github_connected ? `@${s.github_login}` : "GitHub not connected",
    s.github_connected ? "ok" : "warn",
  );
  setPill("pill-repos", `${s.enabled_count}/${s.repo_count} repos enabled`);
  setPill("pill-indexed", `${s.indexed_ok} indexed`);
  setPill("pill-mode", `sync: ${s.sync_mode.replace("_", " ")}`);

  el("github-badge").textContent = s.github_connected ? "connected" : "not connected";
  el("repos-badge").textContent = String(s.repo_count);
  el("github-meta").textContent = s.github_connected
    ? `Connected as @${s.github_login}.`
    : s.oauth_configured
      ? "Ready — click Connect GitHub to authorize repository access."
      : "OAuth Client ID missing. Official builds should not hit this state.";
  el("oauth-setup").hidden = s.oauth_configured;
  el("connect-github").hidden = s.github_connected;
  el("disconnect-github").hidden = !s.github_connected;
  el("sync-mode").value = s.sync_mode;
}

function setPill(id, text, tone) {
  const pill = el(id);
  pill.textContent = text;
  pill.className = tone ? `pill pill--${tone}` : "pill";
}

/* ---------- Repositories ---------- */

let allRepos = [];

async function refreshRepos() {
  const { repos } = await api("/api/repos");
  allRepos = repos;
  renderRepos();
}

function renderRepos() {
  const root = el("repos");
  const query = el("repo-filter").value.trim().toLowerCase();
  const repos = query
    ? allRepos.filter((repo) =>
        [repo.full_name, repo.readme_summary, repo.description, (repo.tags || []).join(" ")]
          .join(" ")
          .toLowerCase()
          .includes(query),
      )
    : allRepos;

  root.innerHTML = "";
  if (!repos.length) {
    root.innerHTML = allRepos.length
      ? "<p class='hint'>No repositories match this filter.</p>"
      : "<p class='hint'>No repos yet. Connect GitHub and sync.</p>";
    return;
  }

  for (const repo of repos) {
    const card = document.createElement("article");
    card.className = "card";
    const statusTone =
      repo.sync_status === "ok" ? "tag tag--ok" : repo.sync_status === "error" ? "tag tag--error" : "tag";
    card.innerHTML = `
      <header>
        <div>
          <h3><a href="${escapeHtml(repo.html_url)}" target="_blank" rel="noreferrer">${escapeHtml(repo.full_name)}</a></h3>
          <p class="meta">${escapeHtml(repo.readme_summary || repo.description || "No summary")}</p>
        </div>
        <label class="switch" title="Available to the agent">
          <input type="checkbox" data-repo="${escapeHtml(repo.full_name)}" ${repo.enabled ? "checked" : ""} />
          <span class="slider"></span>
        </label>
      </header>
      <div class="tags">
        ${(repo.tags || []).slice(0, 10).map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join("")}
        <span class="${statusTone}">${escapeHtml(repo.sync_status)}</span>
      </div>
    `;
    root.appendChild(card);
  }

  root.querySelectorAll("input[type=checkbox]").forEach((box) => {
    box.addEventListener("change", async () => {
      const full = box.getAttribute("data-repo");
      const [owner, name] = full.split("/");
      await api(`/api/repos/${owner}/${name}/enabled`, {
        method: "POST",
        body: JSON.stringify({ enabled: box.checked }),
      });
      const repo = allRepos.find((r) => r.full_name === full);
      if (repo) repo.enabled = box.checked;
      await refreshStatus();
    });
  });
}

el("repo-filter").addEventListener("input", renderRepos);

/* ---------- Reuse flow ---------- */

let tasks = [];
let followLatest = true;
let liveSource = null;
let latestStepId = 0;
let highlightedStepId = 0;
let refreshInFlight = null;

async function refreshTasks(options = {}) {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const data = await api("/api/tasks");
    tasks = data.tasks;
    el("tasks-badge").textContent = String(tasks.length);

    const select = el("task-select");
    const previous = select.value;
    select.innerHTML = tasks
      .map(
        (task) =>
          `<option value="${escapeHtml(task.id)}">${escapeHtml(shorten(task.description, 70))} — ${escapeHtml(formatTime(task.updated_at))}</option>`,
      )
      .join("");

    if (followLatest && tasks[0]) {
      select.value = tasks[0].id;
    } else if (previous && tasks.some((t) => t.id === previous)) {
      select.value = previous;
    }

    const current = selectedTask();
    const newestStep = current?.steps?.at(-1);
    latestStepId = Math.max(latestStepId, newestStep?.id ?? 0);
    if (options.highlightStepId) {
      highlightedStepId = options.highlightStepId;
    } else if (followLatest && newestStep) {
      highlightedStepId = newestStep.id;
    }

    renderRecentActions();
    renderFlow();
    renderJournal();
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

function shorten(text, max) {
  const value = String(text ?? "");
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

el("task-select").addEventListener("change", () => {
  followLatest = false;
  updateLiveToggle();
  highlightedStepId = selectedTask()?.steps?.at(-1)?.id ?? 0;
  renderRecentActions();
  renderFlow();
  renderJournal();
});

el("live-toggle").addEventListener("click", () => {
  followLatest = !followLatest;
  updateLiveToggle();
  if (followLatest && tasks[0]) {
    el("task-select").value = tasks[0].id;
    highlightedStepId = tasks[0].steps?.at(-1)?.id ?? 0;
    renderRecentActions();
    renderFlow();
    renderJournal();
  }
});

function updateLiveToggle() {
  el("live-toggle").textContent = followLatest ? "Pause live" : "Follow latest";
  el("live-toggle").classList.toggle("secondary", followLatest);
  el("live-toggle").classList.toggle("ghost", !followLatest);
}

el("toggle-journal").addEventListener("click", () => {
  const journal = el("journal");
  journal.hidden = !journal.hidden;
  el("toggle-journal").textContent = journal.hidden ? "Show raw journal" : "Hide raw journal";
});

function selectedTask() {
  return tasks.find((task) => task.id === el("task-select").value) ?? tasks[0];
}

function renderRecentActions() {
  const root = el("recent-actions");
  const task = selectedTask();
  const steps = (task?.steps ?? []).slice(-6).reverse();

  if (!steps.length) {
    root.innerHTML = `<span class="activity__empty">No actions yet</span>`;
    return;
  }

  root.innerHTML = steps
    .map((step, index) => {
      const where = step.path || step.repo_full_name || "";
      const isLatest = step.id === highlightedStepId || (!highlightedStepId && index === 0);
      return `<article class="activity-item${isLatest ? " activity-item--latest" : ""}">
        <span class="activity-item__dot"></span>
        <div>
          <strong>${escapeHtml(step.action.replaceAll("_", " "))}</strong>
          ${where ? `<span>${escapeHtml(shorten(where, 52))}</span>` : ""}
        </div>
        <time>${escapeHtml(relativeTime(step.created_at))}</time>
      </article>`;
    })
    .join("");
}

function relativeTime(iso) {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 5) return "now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

const REUSE_ACTION = /(^|_)(reuse|adapt|add|copy|port|apply|insert|merge|integrate)(_|$)/i;

/** Every journal action becomes one node. Ten actions therefore produce ten nodes. */
function buildFlowGraph(task) {
  const steps = task?.steps ?? [];
  const nodes = steps.map((step, index) => ({
    id: `step-${step.id}`,
    column: index,
    title: step.action.replaceAll("_", " "),
    subtitle: stepLocation(step),
    tone: stepTone(step),
    stepIds: [step.id],
    step,
  }));
  const edges = nodes.slice(1).map((node, index) => ({
    from: nodes[index].id,
    to: node.id,
  }));

  return { nodes, edges };
}

function stepLocation(step) {
  if (step.target_path) return `→ ${step.target_path}`;
  if (step.path) return step.path;
  if (step.repo_full_name) return step.repo_full_name;
  if (step.action === "start_task") return "task started";
  return shorten(readableDetail(step.detail), 48) || "agent action";
}

function stepTone(step) {
  if (step.action === "start_task") return "task";
  if (step.action.includes("skip")) return "skip";
  if (REUSE_ACTION.test(step.action)) return "outcome";
  if (step.action === "get_file" || step.action === "search_in_repo") return "code";
  if (step.action === "get_repo_card" || step.action === "list_tree") return "repo";
  if (step.action.includes("search")) return "inspect";
  return "logic";
}

function readableDetail(detail) {
  if (!detail) return "";
  try {
    const parsed = JSON.parse(detail);
    if (parsed.why) return parsed.why;
    if (parsed.query) return parsed.query;
    return "";
  } catch {
    return detail;
  }
}

const NODE_WIDTH = 200;
const NODE_HEIGHT = 74;
const COLUMN_GAP = 78;
const ROW_GAP = 22;

function renderFlow() {
  const root = el("flow");
  const task = selectedTask();

  if (!task) {
    root.innerHTML = "<p class='hint'>No agent tasks logged yet. The flow appears once Cursor uses Spokes.</p>";
    return;
  }

  const { nodes, edges } = buildFlowGraph(task);
  const columns = new Map();
  for (const node of nodes) {
    if (!columns.has(node.column)) columns.set(node.column, []);
    columns.get(node.column).push(node);
  }

  const usedColumns = [...columns.keys()].sort((a, b) => a - b);
  const positions = new Map();
  let maxRows = 0;

  usedColumns.forEach((column, columnIndex) => {
    const items = columns.get(column);
    maxRows = Math.max(maxRows, items.length);
    items.forEach((node, rowIndex) => {
      positions.set(node.id, {
        x: columnIndex * (NODE_WIDTH + COLUMN_GAP),
        y: rowIndex * (NODE_HEIGHT + ROW_GAP),
      });
    });
  });

  // Centre shorter columns against the tallest one.
  const totalHeight = maxRows * NODE_HEIGHT + (maxRows - 1) * ROW_GAP;
  usedColumns.forEach((column) => {
    const items = columns.get(column);
    const columnHeight = items.length * NODE_HEIGHT + (items.length - 1) * ROW_GAP;
    const offset = (totalHeight - columnHeight) / 2;
    for (const node of items) positions.get(node.id).y += offset;
  });

  const width = usedColumns.length * NODE_WIDTH + (usedColumns.length - 1) * COLUMN_GAP;
  const headerHeight = 26;
  const latestNodeIds = new Set(
    nodes.filter((node) => node.stepIds.includes(highlightedStepId)).map((node) => node.id),
  );

  const paths = edges
    .map(({ from, to }) => {
      const a = positions.get(from);
      const b = positions.get(to);
      if (!a || !b) return "";
      const x1 = a.x + NODE_WIDTH;
      const y1 = a.y + NODE_HEIGHT / 2 + headerHeight;
      const x2 = b.x;
      const y2 = b.y + NODE_HEIGHT / 2 + headerHeight;
      const mid = x1 + COLUMN_GAP / 2;
      const latest = latestNodeIds.has(from) || latestNodeIds.has(to);
      return `<path class="${latest ? "flow-edge--latest" : ""}" d="M ${x1} ${y1} H ${mid} V ${y2} H ${x2}" />`;
    })
    .join("");

  const columnLabels = usedColumns
    .map(
      (column, index) => {
        const node = columns.get(column)[0];
        return `<span class="flow__column-title" style="left:${index * (NODE_WIDTH + COLUMN_GAP)}px;width:${NODE_WIDTH}px">Action ${node.step.step_index}</span>`;
      },
    )
    .join("");

  const nodeHtml = nodes
    .map((node) => {
      const { x, y } = positions.get(node.id);
      const latest = node.stepIds.includes(highlightedStepId);
      return `<button type="button" class="flow-node flow-node--${node.tone}${latest ? " flow-node--latest" : ""}" data-step-id="${node.step.id}" style="left:${x}px;top:${y + headerHeight}px;width:${NODE_WIDTH}px;height:${NODE_HEIGHT}px" title="Open action ${node.step.step_index}">
        <span class="flow-node__title">${escapeHtml(node.title)}</span>
        <span class="flow-node__sub">${escapeHtml(node.subtitle)}</span>
      </button>`;
    })
    .join("");

  root.innerHTML = `
    <div class="flow__canvas" style="width:${width}px;height:${totalHeight + headerHeight}px">
      ${columnLabels}
      <svg class="flow__edges" width="${width}" height="${totalHeight + headerHeight}">
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" />
          </marker>
        </defs>
        ${paths}
      </svg>
      ${nodeHtml}
    </div>
  `;
}

el("flow").addEventListener("click", (event) => {
  const node = event.target.closest("[data-step-id]");
  if (!node) return;
  const task = selectedTask();
  const step = task?.steps?.find((item) => item.id === Number(node.dataset.stepId));
  if (task && step) void openStepDetails(task, step);
});

el("close-step").addEventListener("click", closeStepDetails);
el("step-overlay").addEventListener("click", (event) => {
  if (event.target === el("step-overlay")) closeStepDetails();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !el("step-overlay").hidden) closeStepDetails();
});

async function openStepDetails(task, step) {
  const detail = parseDetail(step.detail);
  const sourceStart = step.source_start_line ?? detail.start_line;
  const sourceEnd = step.source_end_line ?? detail.end_line;

  el("step-number").textContent = `Action ${step.step_index} of ${task.steps.length}`;
  el("step-title").textContent = step.action.replaceAll("_", " ");
  el("step-detail").textContent = detail.why || readableDetail(step.detail) || "No explanation recorded.";
  el("step-time").textContent = formatTime(step.created_at);
  el("source-repo").textContent = step.repo_full_name || "No repository source";
  el("source-path").textContent = step.path || "Not recorded";
  el("source-lines").textContent = formatLineRange(sourceStart, sourceEnd);
  el("target-path").textContent = step.target_path || "Not recorded";
  el("target-lines").textContent = formatLineRange(step.target_start_line, step.target_end_line);
  el("step-raw").textContent = JSON.stringify(step, null, 2);
  el("source-code-section").hidden = true;
  el("source-code").textContent = "";
  el("step-overlay").hidden = false;
  document.body.classList.add("drawer-open");

  if (step.repo_full_name && step.path) {
    el("source-code-section").hidden = false;
    el("source-code-range").textContent = "Loading…";
    el("source-code").textContent = "Fetching the source from GitHub…";
    try {
      const source = await api(
        `/api/tasks/${encodeURIComponent(task.id)}/steps/${step.id}/source`,
      );
      el("source-code-range").textContent = `Lines ${source.start_line}–${source.end_line}`;
      el("source-code").innerHTML = source.content
        .map(
          (line) =>
            `<span class="source-line"><span class="source-line__number">${line.line}</span>${escapeHtml(line.text)}</span>`,
        )
        .join("\n");
    } catch (err) {
      el("source-code-range").textContent = "Unavailable";
      el("source-code").textContent = String(err.message || err);
    }
  }
}

function closeStepDetails() {
  el("step-overlay").hidden = true;
  document.body.classList.remove("drawer-open");
}

function parseDetail(value) {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function formatLineRange(start, end) {
  if (!start && !end) return "";
  if (start && end && start !== end) return `Lines ${start}–${end}`;
  return `Line ${start ?? end}`;
}

function renderJournal() {
  const root = el("journal");
  const task = selectedTask();
  if (!task) {
    root.innerHTML = "";
    return;
  }

  const steps = (task.steps || [])
    .map((step) => {
      const where = [step.repo_full_name, step.path].filter(Boolean).join(" / ");
      return `<li>
        <span class="step-head">${step.step_index}. ${escapeHtml(step.action)}</span>
        ${where ? `<span class="step-where"> ${escapeHtml(where)}</span>` : ""}
        <br />${escapeHtml(step.detail)}
      </li>`;
    })
    .join("");

  root.innerHTML = `
    <article class="card">
      <header>
        <div>
          <h3 class="task-title">${escapeHtml(task.description)}</h3>
          <p class="meta">${escapeHtml(task.status)} · ${escapeHtml(formatTime(task.created_at))}</p>
        </div>
        <span class="badge">${(task.steps || []).length} steps</span>
      </header>
      <ol class="steps">${steps || "<li>No steps yet</li>"}</ol>
    </article>
  `;
}

/* ---------- GitHub connection ---------- */

el("save-client-id").addEventListener("click", async () => {
  await api("/api/oauth/config", {
    method: "POST",
    body: JSON.stringify({ client_id: el("client-id").value }),
  });
  el("client-id").value = "";
  await refreshStatus();
});

el("connect-github").addEventListener("click", async () => {
  const button = el("connect-github");
  button.disabled = true;
  el("github-meta").textContent = "";
  try {
    const login = await api("/api/oauth/start", { method: "POST", body: "{}" });
    el("user-code").textContent = login.user_code;
    el("verification-link").href = login.verification_uri;
    el("device-status").textContent = "Waiting for you to approve Spokes on GitHub…";
    el("device-login").hidden = false;
    await copyUserCode();
    await pollLogin(login.login_id, login.interval);
  } catch (err) {
    el("github-meta").textContent = String(err.message || err);
  } finally {
    button.disabled = false;
  }
});

el("copy-code").addEventListener("click", copyUserCode);

async function copyUserCode() {
  const code = el("user-code").textContent;
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    el("copy-code").textContent = "Copied";
    setTimeout(() => {
      el("copy-code").textContent = "Copy code";
    }, 2000);
  } catch {
    el("copy-code").textContent = "Copy manually";
  }
}

el("disconnect-github").addEventListener("click", async () => {
  await api("/api/oauth/disconnect", { method: "POST", body: "{}" });
  el("device-login").hidden = true;
  await refreshStatus();
});

async function pollLogin(loginId, interval) {
  let waitSeconds = Math.max(interval || 5, 5);
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000));
    const result = await api(`/api/oauth/poll/${encodeURIComponent(loginId)}`);
    if (result.status === "pending") {
      waitSeconds = Math.max(result.retry_after || waitSeconds, 5);
      el("device-status").textContent = "Still waiting for approval on GitHub…";
      continue;
    }
    if (result.status === "connected") {
      el("device-login").hidden = true;
      el("github-meta").textContent = `Connected as @${result.login}. Syncing repositories…`;
      await refreshStatus();
      el("sync-now").click();
      return;
    }
    el("device-login").hidden = true;
    el("github-meta").textContent = result.message || "GitHub connection failed.";
    return;
  }
}

/* ---------- Sync ---------- */

el("save-settings").addEventListener("click", async () => {
  await api("/api/settings", {
    method: "POST",
    body: JSON.stringify({ sync_mode: el("sync-mode").value }),
  });
  await refreshStatus();
});

el("sync-now").addEventListener("click", async () => {
  const btn = el("sync-now");
  btn.disabled = true;
  el("sync-badge").textContent = "syncing";
  el("sync-log").textContent = "Syncing owned repositories…";
  try {
    const result = await api("/api/sync", {
      method: "POST",
      body: JSON.stringify({ deep: true }),
    });
    el("sync-log").textContent = JSON.stringify(result, null, 2);
    el("sync-badge").textContent = result.ok ? "up to date" : "finished with errors";
    await Promise.all([refreshStatus(), refreshRepos()]);
  } catch (err) {
    el("sync-log").textContent = String(err.message || err);
    el("sync-badge").textContent = "failed";
  } finally {
    btn.disabled = false;
  }
});

/* ---------- Live activity ---------- */

function connectLiveActivity() {
  liveSource?.close();
  setLiveStatus("connecting", "Connecting");

  liveSource = new EventSource(`/api/events?after=${latestStepId}`);

  liveSource.addEventListener("ready", (event) => {
    const data = JSON.parse(event.data);
    latestStepId = Math.max(latestStepId, data.latest_step_id ?? 0);
    setLiveStatus("live", "Live");
  });

  liveSource.addEventListener("activity", async (event) => {
    const { step } = JSON.parse(event.data);
    latestStepId = Math.max(latestStepId, step.id ?? 0);
    highlightedStepId = step.id ?? highlightedStepId;
    el("last-event-time").textContent = `${step.action.replaceAll("_", " ")} · now`;
    setLiveStatus("live", "Live");
    await refreshTasks({ highlightStepId: step.id });
  });

  liveSource.onerror = () => {
    setLiveStatus("connecting", "Reconnecting");
  };
}

function setLiveStatus(state, label) {
  const status = el("live-status");
  status.className = `live-status live-status--${state}`;
  el("live-status-label").textContent = label;
}

/* ---------- Boot ---------- */

async function boot() {
  const initial = location.hash.replace("#", "");
  if (["connection", "repositories", "flow"].includes(initial)) showView(initial);

  await refreshStatus();
  await refreshRepos();
  await refreshTasks();
  updateLiveToggle();
  connectLiveActivity();

  // SSE is primary; this fallback catches sleep/wake and temporarily broken streams.
  setInterval(() => {
    if (document.visibilityState === "visible") void refreshTasks();
  }, 10_000);
}

boot().catch((err) => {
  setPill("pill-github", String(err.message || err), "warn");
});
