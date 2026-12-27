import { memo, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import {
  addWorktree,
  checkout,
  createBranch,
  deleteBranch,
  pushBranch,
  renameBranch,
  type BranchInfo,
  type WorktreeMetadata,
} from "../lib/ipc";
import { relTime } from "../lib/relTime";
import { ContextMenu, PromptPopover, type MenuItem } from "./ContextMenu";
import { Icon } from "./Icon";
import { copyText } from "./Toast";

type PromptKind = "new" | "rename" | "delete" | "force-push" | "create";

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
    <>
      <button className="listgroup" aria-expanded={open} onClick={onToggle}>
        <span className="row" style={{ gap: 6 }}>
          <Icon name={open ? "down" : "right"} size={12} />
          {label}
        </span>
        {count}
      </button>
      {open && children}
    </>
  );
}

type BranchProps = {
  repoId: string;
  branches: BranchInfo[];
  worktrees: WorktreeMetadata[];
  focusedWorktreePath: string;
  /** Focused worktree path to route checkout to; undefined = registered repo path. */
  worktreeArg: string | undefined;
  onFocusWorktree: (path: string) => void;
  selectedRefs: string[];
  onSelect: (ref: string | null, additive: boolean) => void;
  /** Open the Compare tab on `head` against `base`. */
  onCompare: (base: string, head: string) => void;
  showRemoteDefault: boolean;
  /** Start point for "New branch" (the focused worktree's ref). */
  newFrom: string;
  /** Rendered in the narrow-window Branches dialog rather than as the sidebar. */
  inDialog?: boolean;
  onToast: (msg: string) => void;
  onChanged: () => void;
};

// The app container is 100vw. At this breakpoint the sidebar is hidden
// and the branch button opens a separate dialog (see workspace.css).
const narrow = "(max-width: 960px)";

export const BranchPane = memo(function BranchPane({
  refreshKey,
  ...props
}: BranchProps & { refreshKey: number }) {
  // Defer mounting hundreds of hidden buttons until the first wide view.
  // Keep them mounted after that so resizing preserves filter and scroll.
  const [mounted, setMounted] = useState(() => props.inDialog || !window.matchMedia(narrow).matches);
  useEffect(() => {
    if (mounted) return;
    const media = window.matchMedia(narrow);
    const check = () => {
      if (!media.matches) setMounted(true);
    };
    media.addEventListener("change", check);
    check();
    return () => media.removeEventListener("change", check);
  }, [mounted]);

  // Refresh the tooltips on reopen, but only rebuild the rows if a label
  // actually changed. The space-separated labels compare by value in memo.
  const ages = useMemo(
    () => mounted ? props.branches.map((b) => relTime(b.lastCommitTime)).join(" ") : "",
    [mounted, props.branches, refreshKey],
  );
  return mounted ? <BranchList {...props} ages={ages} /> : null;
});

const BranchList = memo(function BranchList({
  repoId,
  branches,
  worktrees,
  focusedWorktreePath,
  worktreeArg,
  onFocusWorktree,
  selectedRefs,
  onSelect,
  onCompare,
  showRemoteDefault,
  newFrom,
  inDialog = false,
  onToast,
  onChanged,
}: BranchProps & { ages: string }) {
  const [filter, setFilter] = useState("");
  const [openLocal, setOpenLocal] = useState(true);
  const [openRemote, setOpenRemote] = useState(showRemoteDefault);
  const [menu, setMenu] = useState<{ x: number; y: number; branch: BranchInfo } | null>(null);
  const [prompt, setPrompt] = useState<{
    x: number;
    y: number;
    kind: PromptKind;
    branch: BranchInfo | null; // null: "New branch" from the focused ref
    /** Delete escalated to -D after git refused -d with "not fully merged". */
    force?: boolean;
  } | null>(null);

  const f = filter.trim().toLowerCase();
  const match = (b: BranchInfo) => b.name.toLowerCase().includes(f);
  // The focused worktree's branch is what we mark "current" (the ● follows
  // focus, not the main worktree's HEAD).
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
  const openMenuAt = (e: MouseEvent<HTMLElement>, b: BranchInfo) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ x: r.right - 232, y: r.bottom + 4, branch: b });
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
        onClick: () => run(checkout(repoId, b.name, worktreeArg), `Checked out ${target}`),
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
      onClick: () => copyText(b.name, "Name copied", onToast),
    });
    return items;
  };

  const row = (b: BranchInfo) => {
    const selected = selectedRefs.includes(b.name);
    const isCurrent = b.name === currentName;
    const wt = !b.isRemote && !isCurrent && worktrees.find((w) => w.branch === b.name);
    const sync = [b.ahead ? `↑${b.ahead}` : "", b.behind ? `↓${b.behind}` : ""]
      .filter(Boolean)
      .join(" ");
    return (
      <div
        key={b.name}
        className={`item ${selected ? "selected" : ""}`}
        onContextMenu={(e) => openMenu(e, b)}
      >
        <button
          className="grow"
          title={`${b.name} · ${relTime(b.lastCommitTime)} · ${b.lastCommitSubject}\n⌘-click to add to the view`}
          onClick={(e) => onSelect(b.name, e.metaKey || e.ctrlKey)}
        >
          <span className={isCurrent ? "green" : "meta"}>
            <Icon name="branch" size={14} />
          </span>
          <span className="name">{b.name}</span>
          {isCurrent && <i className="pip green" />}
        </button>
        {sync && (
          <button
            className="hint mono"
            style={{ padding: "0 3px", height: 22 }}
            title={`Compare with ${b.upstream ?? "upstream"}`}
            onClick={() => b.upstream && onCompare(b.upstream, b.name)}
          >
            {sync}
          </button>
        )}
        {wt && (
          <button
            className="ib sm"
            title={`Focus its worktree · ${wt.path}`}
            onClick={() => onFocusWorktree(wt.path)}
          >
            <Icon name="worktrees" size={13} />
          </button>
        )}
        <button
          className="ib more sm"
          title={`Actions for ${b.name}`}
          onClick={(e) => openMenuAt(e, b)}
        >
          <Icon name="ellipsis" size={14} />
        </button>
      </div>
    );
  };

  return (
    <aside className={inDialog ? "stack grow" : "side branchlist"}>
      {!inDialog && (
        <div className="bar">
          <h2>Branches</h2>
          <button
            className="ib sm"
            title="New branch"
            onClick={(e) => setPrompt({ x: e.clientX, y: e.clientY, kind: "create", branch: null })}
          >
            <Icon name="plus" size={16} />
          </button>
        </div>
      )}
      <div className="searchrow" style={{ padding: "0 8px 6px" }}>
        <label className="ctrl">
          <Icon name="search" size={14} />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter branches"
            aria-label="Filter branches"
          />
        </label>
      </div>
      <div className="scroll padlist">
        <div className={`item ${selectedRefs.length === 0 ? "selected" : ""}`}>
          <button className="grow" onClick={() => onSelect(null, false)}>
            <Icon name="graph" size={15} />
            All branches
          </button>
        </div>
        <Group
          label="Local"
          count={current.length + local.length}
          open={openLocal}
          onToggle={() => setOpenLocal((o) => !o)}
        >
          {current.length + local.length === 0 ? (
            <p className="hint" style={{ padding: "2px 10px" }}>
              {f ? "No matches" : "No local branches"}
            </p>
          ) : (
            openLocal && [...current, ...local].map(row)
          )}
        </Group>
        <Group
          label="Remotes"
          count={remote.length}
          open={openRemote}
          onToggle={() => setOpenRemote((o) => !o)}
        >
          {remote.length === 0 ? (
            <p className="hint" style={{ padding: "2px 10px" }}>
              {f
                ? "No matches"
                : showRemoteDefault
                  ? "No remote branches"
                  : "Hidden — turn on “Show remote branches” in Settings"}
            </p>
          ) : (
            openRemote && remote.map(row)
          )}
        </Group>
      </div>

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu)} onClose={() => setMenu(null)} />
      )}

      {prompt &&
        (() => {
          const common = { x: prompt.x, y: prompt.y, onClose: () => setPrompt(null) };
          const b = prompt.branch;
          if (!b) {
            return (
              <PromptPopover
                {...common}
                title={`New branch from ${newFrom.length === 40 ? newFrom.slice(0, 7) : newFrom}`}
                withInput
                placeholder="branch name"
                confirmLabel="Create"
                onConfirm={async (v) => {
                  await createBranch(repoId, v, newFrom);
                  onToast(`Created ${v}`);
                  onChanged();
                }}
              />
            );
          }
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
    </aside>
  );
});
