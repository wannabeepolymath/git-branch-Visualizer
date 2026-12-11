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
  const [projects, setProjects] = useState<Project[]>([]);
  const [filter, setFilter] = useState<Filter>("All");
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
      ...(row.prunable ? [] : [{ label: "Focus", onClick: () => onGo(repo.id, row.path, false) }]),
      ...(row.dirty
        ? [{ label: "Review changes", onClick: () => onGo(repo.id, row.path, true) }]
        : []),
      ...openTargets.map((t) => ({
        label: `Open in ${t.name}`,
        onClick: () => open(repo, row, t.id),
      })),
      {
        label: "Copy path",
        onClick: () => {
          void navigator.clipboard.writeText(row.path);
          onToast("Path copied");
        },
      },
    ];
    if (row.prunable)
      items.push({
        label: "Forget missing worktrees",
        onClick: () =>
          void act(pruneWorktrees(repo.id), "Pruned").catch((e: unknown) => onToast(String(e))),
      });
    else if (!row.isMain)
      items.push({
        label: "Remove…",
        danger: true,
        onClick: () => setPrompt({ kind: "remove", x: menu?.x ?? 0, y: menu?.y ?? 0, repo, row }),
      });
    return items;
  };

  const counts = (Object.keys(FILTERS) as Filter[]).map((f) => [
    f,
    projects.reduce((n, p) => n + (p.rows?.filter(FILTERS[f]).length ?? 0), 0),
  ]) as [Filter, number][];

  const row = (repo: RepoInfo, r: Row) => {
    const focused = repo.id === activeRepoId && r.path === focusedPath;
    return (
      <div
        key={r.path}
        role="button"
        title={`${r.path}\nClick to focus · right-click for more`}
        onClick={() =>
          r.prunable ? onToast("This worktree's folder is missing") : onGo(repo.id, r.path, false)
        }
        onContextMenu={(e: MouseEvent) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY, repo, row: r });
        }}
        className={`flex h-8 cursor-default items-center gap-2 px-3 text-[12px] ${
          focused ? "bg-sel text-sel-fg" : "hover:bg-hover"
        } ${r.prunable ? "opacity-50" : ""}`}
      >
        <span className={`size-1.5 shrink-0 rounded-full ${focused ? "bg-good" : ""}`} />
        <span className="min-w-0 flex-1 truncate">
          <span className="font-mono">{r.branch ?? r.head.slice(0, 7)}</span>
          <span className="ml-2 text-[10px] text-faint">
            {r.prunable ? "missing" : r.branch ? tail(r.path) : "detached"}
          </span>
        </span>
        {r.isMain && <span className="shrink-0 text-[10px] text-faint">main</span>}
        {r.locked && <span className="shrink-0 text-[10px] text-faint">locked</span>}
        {r.dirty && (
          <button
            title="Open in Changes"
            onClick={(e) => {
              e.stopPropagation();
              onGo(repo.id, r.path, true);
            }}
            className="shrink-0 rounded-full bg-warn/15 px-1.5 text-[10px] leading-[15px] text-warn hover:bg-warn/25"
          >
            changes
          </button>
        )}
        {r.branch && !r.hasUpstream && !r.isMain && (
          <span className="shrink-0 text-[10px] text-faint" title="No upstream branch">
            local
          </span>
        )}
        {(r.ahead > 0 || r.behind > 0) && (
          <span
            className="shrink-0 text-[10px] text-faint tabular-nums"
            title="Ahead / behind upstream"
          >
            {r.ahead > 0 ? `↑${r.ahead}` : ""}
            {r.ahead > 0 && r.behind > 0 ? " " : ""}
            {r.behind > 0 ? `↓${r.behind}` : ""}
          </span>
        )}
        <button
          className="shrink-0 rounded px-1 text-[12px] leading-none text-faint hover:bg-hover hover:text-fg"
          title="Open (default app)"
          onClick={(e) => {
            e.stopPropagation();
            open(repo, r);
          }}
        >
          ↗
        </button>
      </div>
    );
  };

  const visible = projects
    .map((p) => ({ ...p, shown: (p.rows ?? []).filter(FILTERS[filter]) }))
    .filter((p) => p.rows === null || p.error || p.shown.length > 0 || filter === "All");

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-edge px-2">
        {counts.map(([f, n]) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded px-1.5 py-0.5 text-[11px] ${
              filter === f ? "bg-panel2 text-fg ring-1 ring-edge" : "text-faint hover:text-muted"
            }`}
          >
            {f}
            <span className="ml-1 tabular-nums">{n}</span>
          </button>
        ))}
        <span className="flex-1" />
        <button
          title={`New worktree in the current project, branching from ${newFrom}`}
          onClick={(e) => setPrompt({ kind: "new", x: e.clientX, y: e.clientY })}
          className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-accent hover:bg-hover"
        >
          + New
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {visible.length === 0 && (
          <div className="py-8 text-center text-[12px] text-faint">Nothing here</div>
        )}
        {visible.map((p) => (
          <div key={p.repo.id}>
            <div className="sticky top-0 z-[1] flex items-center gap-2 bg-surface px-3 pt-2 pb-1 text-[10px] font-semibold tracking-wide text-faint uppercase">
              <span className="truncate" title={p.repo.path}>
                {p.repo.name}
              </span>
              {p.rows && <span className="font-normal tabular-nums">{p.shown.length}</span>}
            </div>
            {p.rows === null ? (
              <div className="px-3 py-1 text-[11px] text-faint">Loading…</div>
            ) : p.error ? (
              <div className="px-3 py-1 text-[11px] break-words text-del">{p.error}</div>
            ) : (
              p.shown.map((r) => row(p.repo, r))
            )}
          </div>
        ))}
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
