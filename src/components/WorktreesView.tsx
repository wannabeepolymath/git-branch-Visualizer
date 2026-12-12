import { cached, remember } from "../lib/cache";
import { useEffect, useState, type MouseEvent } from "react";
import {
  addWorktree,
  getBranches,
  getWorktrees,
  IGNORED_FILES,
  openWorktree,
  pruneWorktrees,
  removeWorktree,
  type BranchInfo,
  type OpenTarget,
  type RepoInfo,
  type WorktreeInfo,
} from "../lib/ipc";
import { ContextMenu, PromptPopover, type MenuItem } from "./ContextMenu";
import { IconButton, Monogram, tildePath } from "./Header";
import { plural } from "./CompareView";
import { Icon } from "./Icon";

type Row = WorktreeInfo & { ahead: number; behind: number; hasUpstream: boolean };
type Project = { repo: RepoInfo; rows: Row[] | null; error?: string };
type Filter = "All" | "Changes" | "Unpushed" | "Behind";
const FILTERS: Record<Filter, (r: Row) => boolean> = {
  All: () => true,
  Changes: (r) => r.dirty,
  Unpushed: (r) => r.ahead > 0 || (!!r.branch && !r.hasUpstream),
  Behind: (r) => r.behind > 0,
};

const tail = (path: string) => path.split("/").slice(-2).join("/");

async function load(repo: RepoInfo): Promise<Project> {
  try {
    const [ws, bs] = await Promise.all([getWorktrees(repo.id), getBranches(repo.id)]);
    const byName = new Map<string, BranchInfo>(
      bs.filter((b) => !b.isRemote).map((b) => [b.name, b]),
    );
    const rows = ws.map((w) => {
      const b = w.branch ? byName.get(w.branch) : undefined;
      return { ...w, ahead: b?.ahead ?? 0, behind: b?.behind ?? 0, hasUpstream: !!b?.upstream };
    });
    return { repo, rows };
  } catch (e) {
    return { repo, rows: [], error: String(e) };
  }
}

/**
 * The Worktrees tab: every worktree of every project, with what needs attention
 * (changes, unpushed or incoming commits, missing directories). Clicking a row
 * switches to that project and focuses the worktree.
 */
export function WorktreesView({
  repos,
  activeRepoId,
  focusedPath,
  newFrom,
  refreshKey,
  openTargets,
  defaultOpenTarget,
  onGo,
  onToast,
  onChanged,
}: {
  repos: RepoInfo[];
  activeRepoId: string;
  focusedPath: string;
  /** Where a new branch starts: the focused worktree's branch. */
  newFrom: string;
  refreshKey: number;
  openTargets: OpenTarget[];
  defaultOpenTarget: string | null;
  /** Focus a worktree (switching project if needed); `changes` opens the Changes tab. */
  onGo: (repoId: string, path: string, changes: boolean) => void;
  onToast: (msg: string) => void;
  onChanged: () => void;
}) {
  // Last listing from an earlier visit, shown while this visit's reads run.
  const [projects, setProjects] = useState<Project[]>(() => cached("worktreesView") ?? []);
  useEffect(() => {
    remember("worktreesView", projects);
  }, [projects]);
  const [filter, setFilter] = useState<Filter>("All");
  const [group, setGroup] = useState(""); // repo id, "" = all projects
  const [query, setQuery] = useState("");
  const [smallSearch, setSmallSearch] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; repo: RepoInfo; row: Row } | null>(null);
  const [prompt, setPrompt] = useState<
    | { kind: "new"; x: number; y: number }
    | { kind: "remove"; x: number; y: number; repo: RepoInfo; row: Row; ignored?: boolean }
    | null
  >(null);
  const reposKey = repos.map((r) => `${r.id}\n${r.path}`).join("\n");

  // ponytail: two git calls per project (+ one status per worktree) on each refresh;
  // fine for a handful of projects. Load only the active project on refresh if it drags.
  useEffect(() => {
    let live = true;
    setProjects((cur) =>
      repos.map((repo) => cur.find((p) => p.repo.id === repo.id) ?? { repo, rows: null }),
    );
    for (const repo of repos) {
      void load(repo).then((p) => {
        if (live) setProjects((cur) => cur.map((x) => (x.repo.id === repo.id ? p : x)));
      });
    }
    return () => {
      live = false;
    };
  }, [reposKey, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const scoped = group ? projects.filter((p) => p.repo.id === group) : projects;

  const act = (p: Promise<unknown>, ok: string) =>
    p.then(() => {
      onToast(ok);
      onChanged();
    });

  const open = (repo: RepoInfo, row: Row, targetId?: string) => {
    const id = targetId ?? defaultOpenTarget ?? openTargets[0]?.id;
    if (!id) return onToast("No open target configured — add one in Settings");
    openWorktree(repo.id, row.path, id).catch((e: unknown) => onToast(String(e)));
  };

  const menuItems = (repo: RepoInfo, row: Row): MenuItem[] => {
    const items: MenuItem[] = [
      ...(row.prunable
        ? []
        : [{ label: "Focus worktree", onClick: () => onGo(repo.id, row.path, false) }]),
      ...(row.dirty
        ? [{ label: "Review changes", onClick: () => onGo(repo.id, row.path, true) }]
        : []),
      ...openTargets.map((t) => ({
        label: `Open in ${t.name}`,
        onClick: () => open(repo, row, t.id),
      })),
      {
        label: "Copy path",
        onClick: () =>
          void navigator.clipboard.writeText(row.path).then(
            () => onToast("Path copied"),
            (e: unknown) => onToast(`Couldn't copy: ${String(e)}`),
          ),
      },
    ];
    if (row.prunable)
      items.push({
        label: "Forget missing worktrees",
        onClick: () =>
          void act(pruneWorktrees(repo.id), "Pruned").catch((e: unknown) => onToast(String(e))),
      });
    // The project itself may be a linked worktree: removing it would orphan the project entry.
    else if (!row.isMain && row.path !== repo.path)
      items.push({
        label: "Remove worktree…",
        danger: true,
        divider: true,
        onClick: () => setPrompt({ kind: "remove", x: menu?.x ?? 0, y: menu?.y ?? 0, repo, row }),
      });
    return items;
  };

  const counts = (Object.keys(FILTERS) as Filter[]).map((f) => [
    f,
    scoped.reduce((n, p) => n + (p.rows?.filter(FILTERS[f]).length ?? 0), 0),
  ]) as [Filter, number][];

  const menuAt = (e: MouseEvent<HTMLElement>, repo: RepoInfo, r: Row) => {
    e.preventDefault();
    e.stopPropagation();
    const b = e.currentTarget.getBoundingClientRect();
    const fromButton = e.type === "click";
    setMenu({
      x: fromButton ? b.right - 180 : e.clientX,
      y: fromButton ? b.bottom + 4 : e.clientY,
      repo,
      row: r,
    });
  };

  const row = (repo: RepoInfo, r: Row) => {
    const focused = repo.id === activeRepoId && r.path === focusedPath;
    const name = r.branch ?? r.head.slice(0, 7);
    const noUpstream = !!r.branch && !r.hasUpstream; // same test as the Unpushed filter
    return (
      <div
        key={r.path}
        className={`treeRow ${focused ? "current" : ""}`}
        style={r.prunable ? { opacity: 0.5 } : undefined}
        onContextMenu={(e) => menuAt(e, repo, r)}
      >
        <button
          className="treeName"
          title={r.prunable ? "This worktree's folder is missing" : `Focus ${name}`}
          onClick={() =>
            r.prunable ? onToast("This worktree's folder is missing") : onGo(repo.id, r.path, false)
          }
        >
          <Icon name="branch" size={15} />
          <span className="grow ellipsis">
            <span className={r.branch ? "" : "mono"}>{name}</span>
            {focused && <span className="green currentTree">Current</span>}
            <span className="block meta ellipsis">{tildePath(r.path)}</span>
          </span>
        </button>
        <button
          className="treeStatus"
          title={`View changes for ${name}`}
          disabled={r.prunable}
          onClick={() => onGo(repo.id, r.path, true)}
        >
          {r.dirty ? (
            <span className="row orange" style={{ gap: 6 }}>
              <span className="pip" />
              <span className="not-small">Modified</span>
            </span>
          ) : (
            <span className="row meta" style={{ gap: 6 }}>
              <Icon name="check" size={14} />
              <span className="not-small">Clean</span>
            </span>
          )}
        </button>
        {r.ahead > 0 || r.behind > 0 ? (
          <span className="treeSync green mono" title="Ahead / behind upstream">
            {r.ahead > 0 && `↑${r.ahead}`}
            {r.ahead > 0 && r.behind > 0 && " "}
            {r.behind > 0 && `↓${r.behind}`}
          </span>
        ) : noUpstream ? (
          // div, not span: the narrow layout hides span.treeSync icons on clean rows.
          <div className={`treeSync ${r.isMain ? "meta" : "sky"}`} title="No upstream branch">
            <Icon name="push" size={13} />
            <span className="not-small">{r.isMain ? "No upstream" : "Not published"}</span>
          </div>
        ) : r.branch ? (
          <span className="treeSync meta" title="In sync with its upstream">
            <Icon name="check" size={13} />
            <span className="not-small">Up to date</span>
          </span>
        ) : (
          <span className="treeSync meta">—</span>
        )}
        <div className="row" style={{ gap: 4, minWidth: 0 }}>
          {r.prunable && <span className="chip red">missing</span>}
          {!r.branch && !r.prunable && <span className="chip orange">detached</span>}
          {r.isMain && (
            <span className="chip muted not-small" title="The repository's original folder">
              primary
            </span>
          )}
          {r.locked && <span className="chip muted">locked</span>}
        </div>
        <span className="when mono meta" style={{ textAlign: "right" }}>
          {r.head.slice(0, 7)}
        </span>
        <div className="row treeAct">
          <IconButton
            icon="terminal"
            size={15}
            className="not-small"
            label="Open (default app)"
            disabled={r.prunable}
            onClick={() => open(repo, r)}
          />
          <IconButton
            icon="ellipsis"
            label={`Manage ${name}`}
            onClick={(e) => menuAt(e, repo, r)}
          />
        </div>
      </div>
    );
  };

  const q = query.trim().toLowerCase();
  const matches = (repo: RepoInfo, r: Row) =>
    !q || [repo.name, r.branch ?? r.head, r.path].join(" ").toLowerCase().includes(q);
  const visible = scoped
    .map((p) => ({
      ...p,
      shown: (p.rows ?? []).filter((r) => FILTERS[filter](r) && matches(p.repo, r)),
    }))
    .filter((p) => p.rows === null || p.error || p.shown.length > 0);

  const searchBox = (
    <label className="ctrl">
      <Icon name="search" size={14} />
      <input
        value={query}
        placeholder="Branch, project or folder…"
        aria-label="Search worktrees"
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
      />
    </label>
  );

  return (
    <div className="stack grow workpage">
      <div className="bar">
        <h1>Worktrees</h1>
        {repos.length > 1 && (
          <select
            value={group}
            aria-label="Filter by project"
            onChange={(e) => setGroup(e.target.value)}
          >
            <option value="">All projects</option>
            {repos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        )}
        <div className="grow" />
        <IconButton
          icon="search"
          label="Search worktrees"
          className="only-small"
          onClick={() => setSmallSearch((v) => !v)}
        />
        <button
          className="btn bordered"
          title={`New worktree in the current project, branching from ${newFrom}`}
          onClick={(e) => setPrompt({ kind: "new", x: e.clientX, y: e.clientY })}
        >
          <Icon name="plus" size={15} />
          <span className="not-small">New worktree</span>
        </button>
      </div>
      <div className="tabs worktabs">
        {counts.map(([f, n]) => (
          <button
            key={f}
            className="route"
            aria-current={filter === f ? "page" : undefined}
            onClick={() => setFilter(f)}
          >
            {f}
            <span className="count">{n}</span>
          </button>
        ))}
        <div className="grow" />
        <div className="not-small">{searchBox}</div>
      </div>
      {smallSearch && <div className="only-small workSearchBox">{searchBox}</div>}
      <div className="scroll treeRows">
        {visible.length === 0 ? (
          <div className="blank">
            <Icon name="search" size={26} />
            <h2>No matching worktrees</h2>
            <p>Try another project, filter or name.</p>
            <button
              className="btn bordered"
              onClick={() => {
                setFilter("All");
                setGroup("");
                setQuery("");
              }}
            >
              Clear filters
            </button>
          </div>
        ) : (
          <>
            <div className="treeRow columnNames">
              <span>Branch & folder</span>
              <span>Changes</span>
              <span>Upstream</span>
              <span>Notes</span>
              <span>Head</span>
              <span />
            </div>
            {visible.map((p) => (
              <div key={p.repo.id} className="treegroup">
                <h3 className="row" style={{ gap: 9 }} title={p.repo.path}>
                  <Monogram repo={p.repo} />
                  {p.repo.name}
                  {p.rows && <span className="meta">{plural(p.shown.length, "worktree")}</span>}
                </h3>
                {p.rows === null ? (
                  <p className="meta" style={{ padding: "6px 0" }}>
                    Loading…
                  </p>
                ) : p.error ? (
                  <p className="red break-words select-text" style={{ padding: "6px 0" }}>
                    {p.error}
                  </p>
                ) : (
                  p.shown.map((r) => row(p.repo, r))
                )}
              </div>
            ))}
          </>
        )}
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems(menu.repo, menu.row)}
          onClose={() => setMenu(null)}
        />
      )}
      {prompt?.kind === "new" && (
        <PromptPopover
          x={prompt.x}
          y={prompt.y}
          title={`New worktree — an existing branch, or a new one from ${newFrom}`}
          withInput
          placeholder="branch name"
          confirmLabel="Create"
          onClose={() => setPrompt(null)}
          onConfirm={async (branch) => {
            const path = await addWorktree(activeRepoId, branch, newFrom);
            onToast(`Created worktree at ${tail(path)}`);
            onChanged();
            onGo(activeRepoId, path, false);
          }}
        />
      )}
      {prompt?.kind === "remove" && (
        <PromptPopover
          x={prompt.x}
          y={prompt.y}
          title={`Remove the worktree at ${tail(prompt.row.path)}? Git refuses if it has changes; the branch is kept.`}
          confirmLabel={prompt.ignored ? "Delete them too" : "Remove"}
          danger
          onClose={() => setPrompt(null)}
          onConfirm={async () => {
            try {
              await removeWorktree(prompt.repo.id, prompt.row.path, !!prompt.ignored);
            } catch (e) {
              // Ignored files (.env, local DBs) would be deleted silently: name
              // them and let the user decide, instead of dead-ending.
              const msg = String(e);
              if (!prompt.ignored && msg.startsWith(IGNORED_FILES)) {
                setPrompt((p) => (p?.kind === "remove" ? { ...p, ignored: true } : p));
                throw `These ignored files will be deleted with it: ${msg.slice(IGNORED_FILES.length)}`;
              }
              throw e;
            }
            onToast("Worktree removed");
            onChanged();
          }}
        />
      )}
    </div>
  );
}
