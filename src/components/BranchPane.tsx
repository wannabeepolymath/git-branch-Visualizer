import { memo, useState, type MouseEvent, type ReactNode } from "react";
import {
  addWorktree,
  checkout,
  createBranch,
  deleteBranch,
  pushBranch,
  renameBranch,
  type BranchInfo,
  type OpenTarget,
  type WorktreeInfo,
} from "../lib/ipc";
import { relTime } from "../lib/relTime";
import { ContextMenu, PromptPopover, type MenuItem } from "./ContextMenu";
import { WorktreePane } from "./WorktreePane";

type PromptKind = "new" | "rename" | "delete" | "force-push";

function Group({
  label,
  count,
  open,
  onToggle,
  children,
}: {
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div>
      <button
        className="flex w-full items-center gap-1 px-2 py-1 text-[10px] font-semibold tracking-wider text-faint uppercase hover:text-muted"
        onClick={onToggle}
      >
        <svg
          width="8"
          height="8"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={open ? "rotate-90" : ""}
        >
          <path d="m9 18 6-6-6-6" />
        </svg>
        {label}
        <span className="font-normal tabular-nums">{count}</span>
      </button>
      {open && children}
    </div>
  );
}

// Memoized: App re-renders on every search keystroke, sidebar-drag mousemove and
// toast, and this list builds a row per branch (no virtualization). Every prop App
// passes is stable unless its data actually changed.
// ponytail: not virtualized; renders only on real changes now — window it if the
// filter ever lags on thousands of branches.
export const BranchPane = memo(function BranchPane({
  repoId,
  branches,
  worktrees,
  focusedWorktreePath,
  worktreeArg,
  onFocusWorktree,
  openTargets,
  defaultOpenTarget,
  selectedRefs,
  onSelect,
  onCompare,
  showRemoteDefault,
  onToast,
  onChanged,
}: {
  repoId: string;
  branches: BranchInfo[];
  worktrees: WorktreeInfo[];
  focusedWorktreePath: string;
  /** Focused worktree path to route checkout to; undefined = registered repo path. */
  worktreeArg: string | undefined;
  onFocusWorktree: (path: string) => void;
  openTargets: OpenTarget[];
  defaultOpenTarget: string | null;
  selectedRefs: string[];
  onSelect: (ref: string | null, additive: boolean) => void;
  /** Open the Compare tab on `head` against `base`. */
  onCompare: (base: string, head: string) => void;
  showRemoteDefault: boolean;
  /** Unused here; changing it re-renders the list so relative times ("3h") stay
   *  current when a refresh (e.g. reopening the window) finds no branch changed. */
  refreshKey: number;
  onToast: (msg: string) => void;
  onChanged: () => void;
}) {
  const [tab, setTab] = useState<"branches" | "worktrees">(() =>
    localStorage.getItem("bv.navTab") === "worktrees" ? "worktrees" : "branches",
  );
  const selectTab = (t: "branches" | "worktrees") => {
    localStorage.setItem("bv.navTab", t);
    setTab(t);
  };
  // Only surface the Worktrees lens when there's more than the main worktree to
  // navigate between; with one, the tab is just noise. Fall back to branches even
  // if "worktrees" was the last-used tab.
  const showWorktreeToggle = worktrees.length > 1;
  const activeTab = showWorktreeToggle && tab === "worktrees" ? "worktrees" : "branches";
  const [filter, setFilter] = useState("");
  const [openLocal, setOpenLocal] = useState(true);
  const [openRemote, setOpenRemote] = useState(showRemoteDefault);
  const [menu, setMenu] = useState<{ x: number; y: number; branch: BranchInfo } | null>(null);
  const [prompt, setPrompt] = useState<{
    x: number;
    y: number;
    kind: PromptKind;
    branch: BranchInfo;
    /** Delete escalated to -D after git refused -d with "not fully merged". */
    force?: boolean;
  } | null>(null);

  const f = filter.trim().toLowerCase();
  const match = (b: BranchInfo) => b.name.toLowerCase().includes(f);
  // Branches checked out in a worktree get a badge; the focused worktree's branch
  // is what we mark "current" (the ● follows focus, not the main worktree's HEAD).
  const worktreeBranches = new Set(
    worktrees.map((w) => w.branch).filter((b): b is string => !!b),
  );
  const focusedWt = worktrees.find((w) => w.path === focusedWorktreePath);
  // A known-but-detached focused worktree has NO current branch — don't fall
  // back to the main worktree's HEAD and mark the wrong branch.
  const currentName = focusedWt
    ? focusedWt.branch
    : (branches.find((b) => b.isCurrent)?.name ?? null);
  const current = branches.filter((b) => !b.isRemote && b.name === currentName && match(b));
  const local = branches.filter((b) => !b.isRemote && b.name !== currentName && match(b));
  const remote = branches.filter((b) => b.isRemote && match(b));

  const run = (p: Promise<void>, ok: string) =>
    p
      .then(() => {
        onToast(ok);
        onChanged();
      })
      .catch((e: unknown) => onToast(String(e)));

  const openMenu = (e: MouseEvent, b: BranchInfo) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, branch: b });
  };

  const menuItems = (m: { x: number; y: number; branch: BranchInfo }): MenuItem[] => {
    const b = m.branch;
    // For a remote branch, check out the local name ("origin/feat/x" → "feat/x"):
    // git's checkout DWIM creates a tracking branch (or switches to the existing
    // local one) instead of leaving a detached HEAD on the remote ref.
    const target = b.isRemote ? b.name.split("/").slice(1).join("/") || b.name : b.name;
    const items: MenuItem[] = [
      {
        label: "Checkout",
        onClick: () => run(checkout(repoId, target, worktreeArg), `Checked out ${target}`),
      },
      {
        label: "New branch from here…",
        onClick: () => setPrompt({ x: m.x, y: m.y, kind: "new", branch: b }),
      },
    ];
    if (!b.isRemote) {
      // Push: no upstream → publish with -u; otherwise a plain push (count hint)
      // plus a lease-guarded force push behind a confirm.
      if (b.upstream) {
        items.push({
          label: b.ahead > 0 ? `Push (${b.ahead})` : "Push",
          onClick: () =>
            run(pushBranch(repoId, b.name, b.upstream, false, false), `Pushed ${b.name}`),
        });
        items.push({
          label: "Force push…",
          onClick: () => setPrompt({ x: m.x, y: m.y, kind: "force-push", branch: b }),
        });
      } else {
        items.push({
          label: "Publish branch",
          onClick: () => run(pushBranch(repoId, b.name, null, true, false), `Published ${b.name}`),
        });
      }
      items.push(
        {
          label: "Rename…",
          onClick: () => setPrompt({ x: m.x, y: m.y, kind: "rename", branch: b }),
        },
        {
          label: "Delete…",
          danger: true,
          onClick: () => setPrompt({ x: m.x, y: m.y, kind: "delete", branch: b }),
        },
      );
    }
    if (!b.isRemote) {
      const wt = worktrees.find((w) => w.branch === b.name);
      if (wt && wt.path !== focusedWorktreePath)
        items.push({ label: "Focus its worktree", onClick: () => onFocusWorktree(wt.path) });
      else if (!wt)
        items.push({
          label: "Open in new worktree",
          onClick: () =>
            addWorktree(repoId, b.name, "")
              .then((path) => {
                onToast(`Created worktree at ${path.split("/").pop()}`);
                onChanged();
                onFocusWorktree(path);
              })
              .catch((e: unknown) => onToast(String(e))),
        });
    }
    if (currentName && b.name !== currentName)
      items.push({
        label: `Compare with ${currentName}`,
        onClick: () => onCompare(currentName, b.name),
      });
    if (b.upstream)
      items.push({
        label: `Compare with ${b.upstream}`,
        onClick: () => onCompare(b.upstream!, b.name),
      });
    items.push({
      label: "Copy name",
      onClick: () => {
        void navigator.clipboard.writeText(b.name);
        onToast("Name copied");
      },
    });
    return items;
  };

  const row = (b: BranchInfo) => {
    const selected = selectedRefs.includes(b.name);
    return (
      <div
        key={b.name}
        role="button"
        className={`flex h-7 cursor-default items-center gap-1.5 px-2 text-[12px] ${
          selected
            ? "bg-sel text-sel-fg"
            : "hover:bg-hover"
        }`}
        title={b.lastCommitSubject}
        onClick={(e) => onSelect(b.name, e.metaKey || e.ctrlKey)}
        onContextMenu={(e) => openMenu(e, b)}
      >
        {b.name === currentName && <span className="size-1.5 shrink-0 rounded-full bg-good" />}
        <span className="min-w-0 flex-1 truncate">{b.name}</span>
        {!b.isRemote && b.name !== currentName && worktreeBranches.has(b.name) && (
          <span
            className="shrink-0 text-[11px] leading-none text-faint"
            title="Checked out in a worktree"
          >
            ⧉
          </span>
        )}
        {(b.ahead > 0 || b.behind > 0) && (
          <button
            title={`Compare with ${b.upstream ?? "upstream"}`}
            onClick={(e) => {
              e.stopPropagation(); // don't select the row
              if (b.upstream) onCompare(b.upstream, b.name);
            }}
            className="shrink-0 rounded-sm text-[10px] text-faint tabular-nums hover:bg-hover hover:text-fg"
          >
            {b.ahead > 0 ? `↑${b.ahead}` : ""}
            {b.ahead > 0 && b.behind > 0 ? " " : ""}
            {b.behind > 0 ? `↓${b.behind}` : ""}
          </button>
        )}
        <span className="shrink-0 text-[10px] whitespace-nowrap text-faint tabular-nums">
          {relTime(b.lastCommitTime)}
        </span>
      </div>
    );
  };

  return (
    <div className="flex w-full min-w-0 flex-col border-r border-edge">
      <div className="flex flex-col gap-1.5 p-1.5">
        {showWorktreeToggle && (
          <div className="flex rounded border border-edge bg-panel2 p-0.5 text-[11px] font-medium">
            {(["branches", "worktrees"] as const).map((t) => (
              <button
                key={t}
                className={`flex flex-1 items-center justify-center gap-1 rounded px-2 py-0.5 capitalize ${
                  tab === t ? "bg-accent text-accent-fg" : "text-muted hover:text-fg"
                }`}
                onClick={() => selectTab(t)}
              >
                {t}
                {t === "worktrees" && (
                  <span className="tabular-nums opacity-70">{worktrees.length}</span>
                )}
              </button>
            ))}
          </div>
        )}
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={activeTab === "worktrees" ? "Filter worktrees…" : "Filter branches…"}
          className="w-full rounded border border-edge bg-panel2 px-2 py-1 text-[12px] outline-none placeholder:text-faint focus:border-accent"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {activeTab === "worktrees" ? (
          <WorktreePane
            repoId={repoId}
            worktrees={worktrees}
            branches={branches}
            focusedPath={focusedWorktreePath}
            onFocus={onFocusWorktree}
            filter={filter}
            openTargets={openTargets}
            defaultOpenTarget={defaultOpenTarget}
            onToast={onToast}
          />
        ) : (
          <>
            <div
              role="button"
              className={`flex h-7 cursor-default items-center px-2 text-[12px] ${
                selectedRefs.length === 0 ? "bg-sel text-sel-fg" : "hover:bg-hover"
              }`}
              onClick={() => onSelect(null, false)}
            >
              All branches
            </div>

            {current.length > 0 && (
              <>
                <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-faint uppercase">
                  Current
                </div>
                {current.map(row)}
              </>
            )}

            <Group
              label="Local"
              count={local.length}
              open={openLocal}
              onToggle={() => setOpenLocal((o) => !o)}
            >
              {openLocal &&
                (local.length === 0 ? (
                  <div className="px-2 py-1 text-[11px] text-faint">
                    {f ? "No matches" : "No local branches"}
                  </div>
                ) : (
                  local.map(row)
                ))}
            </Group>

            <Group
              label="Remotes"
              count={remote.length}
              open={openRemote}
              onToggle={() => setOpenRemote((o) => !o)}
            >
              {openRemote &&
                (remote.length === 0 ? (
                  <div className="px-2 py-1 text-[11px] text-faint">
                    {f ? "No matches" : "No remote branches"}
                  </div>
                ) : (
                  remote.map(row)
                ))}
            </Group>
          </>
        )}
      </div>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu)} onClose={() => setMenu(null)} />}

      {prompt &&
        (() => {
          const b = prompt.branch;
          const common = { x: prompt.x, y: prompt.y, onClose: () => setPrompt(null) };
          if (prompt.kind === "new") {
            return (
              <PromptPopover
                {...common}
                title={`New branch from ${b.name}`}
                withInput
                placeholder="branch name"
                confirmLabel="Create"
                onConfirm={async (v) => {
                  await createBranch(repoId, v, b.name);
                  onToast(`Created ${v}`);
                  onChanged();
                }}
              />
            );
          }
          if (prompt.kind === "rename") {
            return (
              <PromptPopover
                {...common}
                title="Rename branch"
                withInput
                initial={b.name}
                confirmLabel="Rename"
                onConfirm={async (v) => {
                  await renameBranch(repoId, b.name, v);
                  onToast(`Renamed to ${v}`);
                  onChanged();
                }}
              />
            );
          }
          if (prompt.kind === "force-push") {
            return (
              <PromptPopover
                {...common}
                title={`Force-push "${b.name}"?`}
                confirmLabel="Force push"
                danger
                onConfirm={async () => {
                  await pushBranch(repoId, b.name, b.upstream, false, true);
                  onToast(`Force-pushed ${b.name}`);
                  onChanged();
                }}
              />
            );
          }
          const force = prompt.force ?? false;
          return (
            <PromptPopover
              {...common}
              title={force ? `Force-delete "${b.name}"?` : `Delete "${b.name}"?`}
              confirmLabel={force ? "Force delete" : "Delete"}
              danger
              onConfirm={async () => {
                try {
                  await deleteBranch(repoId, b.name, force);
                } catch (e) {
                  // Safe delete refused: escalate the same popover to -D and let
                  // the user decide, instead of dead-ending on the error.
                  if (!force && String(e).includes("not fully merged")) {
                    setPrompt((p) => (p ? { ...p, force: true } : p));
                    throw `${String(e)}\nPress "Force delete" to delete it anyway.`;
                  }
                  throw e;
                }
                onToast(`Deleted ${b.name}`);
                onChanged();
              }}
            />
          );
        })()}
    </div>
  );
});
