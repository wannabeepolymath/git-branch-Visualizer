import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  checkout,
  fetchRepo,
  getBranches,
  getStatus,
  pullRepo,
  pushBranch,
  quitApp,
  removeRepo,
  reorderRepos,
  updateSettings,
  type BranchInfo,
  type RepoInfo,
  type Settings,
} from "../lib/ipc";
import { changeCount } from "./ChangesView";
import { relTime } from "../lib/relTime";
import { ContextMenu, PromptPopover, useDismiss, type MenuItem } from "./ContextMenu";
import { Icon, type IconName } from "./Icon";

// Fixed hues (not theme tokens) so a project keeps its colour across themes.
const MONO_COLORS = [
  "#8ee1bf",
  "#aacbfc",
  "#ebc38b",
  "#eab1c4",
  "#c7b5f5",
  "#9fdde6",
  "#f0a58c",
  "#cfe39a",
];

/** A stable colour for a name (project, author). */
export function hueFor(key: string): string {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) | 0;
  return MONO_COLORS[Math.abs(h) % MONO_COLORS.length];
}

export function Monogram({ repo }: { repo: RepoInfo }) {
  const words = repo.name.split(/[-_. ]+/).filter(Boolean);
  const text = (words.length > 1 ? words[0][0] + words[1][0] : repo.name.slice(0, 2)).toUpperCase();
  return (
    <span className="monogram" style={{ ["--t" as string]: hueFor(repo.id) }}>
      {text}
    </span>
  );
}

/** `~/code/repo` for a path under the home folder. */
export const tildePath = (p: string) => p.replace(/^\/(Users|home)\/[^/]+/, "~");

export function IconButton({
  icon,
  label,
  className = "",
  size = 16,
  disabled = false,
  onClick,
}: {
  icon: IconName;
  label: string;
  className?: string;
  size?: number;
  disabled?: boolean;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      className={`ib ${className}`}
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={size} />
    </button>
  );
}

interface RepoStat {
  dirty: number; // changed paths in the main worktree
  behind: number; // current branch vs its upstream
  ahead: number;
}

function statLabel(st: RepoStat | undefined): string {
  if (!st) return "";
  const parts = [
    st.dirty && `${st.dirty} changed`,
    st.behind && `${st.behind} behind`,
    st.ahead && `${st.ahead} ahead`,
  ].filter(Boolean);
  return parts.length ? ` — ${parts.join(", ")}` : "";
}

export type Sync = ReturnType<typeof useSync>;

/** Fetch / pull / push for the focused worktree, shared by the top bar and footer. */
export function useSync(
  repoId: string | null,
  worktreeArg: string | undefined,
  branch: BranchInfo | null,
  onChanged: () => void,
  onToast: (msg: string) => void,
) {
  // Both are tagged with the repo they belong to: a fetch started in one project
  // must not show as busy, or as "fetched just now", in the next.
  type Kind = "fetch" | "pull" | "push";
  const [running, setRunning] = useState<{ repo: string; kind: Kind } | null>(null);
  const [fetched, setFetched] = useState<{ repo: string; at: number } | null>(null);
  const busy = running && running.repo === repoId ? running.kind : null;
  const fetchedAt = fetched && fetched.repo === repoId ? fetched.at : null;
  const repoRef = useRef(repoId);
  repoRef.current = repoId;
  const run = (repo: string, kind: Kind, job: Promise<string>) => {
    const mine = { repo, kind };
    setRunning(mine);
    job
      .then((msg) => {
        if (repoRef.current === repo) onToast(msg); // news only where it happened
        onChanged();
      })
      .catch((e: unknown) => onToast(String(e)))
      .finally(() => setRunning((cur) => (cur === mine ? null : cur)));
  };
  const doFetch = () => {
    if (!repoId || busy) return;
    run(
      repoId,
      "fetch",
      fetchRepo(repoId).then((changed) => {
        setFetched({ repo: repoId, at: Date.now() });
        return changed ? "Fetched" : "Everything up to date";
      }),
    );
  };
  const doPull = () => {
    if (!repoId || busy) return;
    run(
      repoId,
      "pull",
      pullRepo(repoId, worktreeArg).then((pulled) => (pulled ? "Pulled" : "Already up to date")),
    );
  };
  const doPush = () => {
    if (!repoId || busy) return;
    if (!branch) return onToast("Check out a branch to push");
    const { name, upstream } = branch;
    run(
      repoId,
      "push",
      pushBranch(repoId, name, upstream, !upstream, false).then(() =>
        upstream ? `Pushed ${name}` : `Published ${name}`,
      ),
    );
  };
  return { busy, fetchedAt, branch, doFetch, doPull, doPush };
}

/** "↑2 ↓1", "Publish", or "" when in sync. */
export const syncText = (b: BranchInfo | null) =>
  !b
    ? ""
    : !b.upstream
      ? "Publish"
      : [b.ahead ? `↑${b.ahead}` : "", b.behind ? `↓${b.behind}` : ""].filter(Boolean).join(" ");

/** Local branches to switch the focused worktree to. */
export function useBranchMenu(
  repoId: string | null,
  branches: BranchInfo[],
  current: string | null,
  worktreeArg: string | undefined,
  onChanged: () => void,
  onToast: (msg: string) => void,
) {
  const [at, setAt] = useState<{ x: number; y: number; el: HTMLElement } | null>(null);
  const open = (e: MouseEvent<HTMLElement>) => {
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    setAt((cur) => (cur?.el === el ? null : { x: r.left, y: r.bottom + 4, el }));
  };
  if (!at) return { open, menu: null };
  const items: MenuItem[] = branches
    .filter((b) => !b.isRemote)
    .map((b) => ({
      label: b.name,
      meta: b.name === current ? "current" : undefined,
      onClick: () => {
        if (!repoId || b.name === current) return;
        checkout(repoId, b.name, worktreeArg)
          .then(() => {
            onToast(`Switched to ${b.name}`);
            onChanged();
          })
          .catch((err: unknown) => onToast(String(err)));
      },
    }));
  const menu = (
    <ContextMenu x={at.x} y={at.y} items={items} anchor={at.el} onClose={() => setAt(null)} />
  );
  return { open, menu };
}

export function Header({
  settings,
  activeRepo,
  inSettings,
  onSwitchRepo,
  onAddRepo,
  onToggleSettings,
  onToast,
  onResetWindow,
  refreshKey,
  onSettingsChange,
  branchLabel,
  onBranchMenu,
  sync,
  onCompareUpstream,
  tools,
}: {
  /** View-specific controls shown after the drag spacer (History's search). */
  tools?: ReactNode;
  settings: Settings;
  activeRepo: RepoInfo | null;
  inSettings: boolean;
  onSwitchRepo: (repoId: string) => void;
  onAddRepo: () => void;
  onToggleSettings: () => void;
  onToast: (msg: string) => void;
  onResetWindow: () => void;
  /** Bumps on every app refresh (incl. window reopen); re-reads rail status. */
  refreshKey: number;
  onSettingsChange: (s: Settings) => void;
  /** Focused worktree's branch, or its short SHA when detached. */
  branchLabel: string | null;
  onBranchMenu: (e: MouseEvent<HTMLElement>) => void;
  sync: Sync;
  onCompareUpstream: () => void;
}) {
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null);
  const [quitConfirm, setQuitConfirm] = useState<{ x: number; y: number } | null>(null);
  const [more, setMore] = useState<{ x: number; y: number; el: HTMLElement } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setOpen(null), []);
  useDismiss(menuRef, closeMenu, open !== null);

  // Project rail: every repo except the ones the user unpinned. The active repo
  // always shows, even unpinned, so the bar says where you are.
  const hidden = settings.hiddenRepoIds;
  const rail = settings.repos.filter((r) => !hidden.includes(r.id) || r.id === activeRepo?.id);
  // The + menu holds only what the bar doesn't show.
  const offRail = settings.repos.filter((r) => !rail.includes(r));
  const railKey = rail.map((r) => r.id).join("\n");
  const [stats, setStats] = useState<Record<string, RepoStat>>({});
  // ponytail: re-reads every rail repo (2 git calls each) on each refresh; fine for a
  // handful of repos. If rails get long, re-read only the active repo on refresh.
  useEffect(() => {
    let dead = false;
    for (const id of railKey.split("\n").filter(Boolean)) {
      Promise.all([getStatus(id), getBranches(id)]).then(
        ([st, bs]) => {
          if (dead) return;
          const cur = bs.find((b) => b.isCurrent && !b.isRemote);
          const dirty = changeCount(st);
          setStats((s) => ({
            ...s,
            [id]: { dirty, behind: cur?.behind ?? 0, ahead: cur?.ahead ?? 0 },
          }));
        },
        () => {}, // a repo that vanished just shows no dot
      );
    }
    return () => {
      dead = true;
    };
  }, [railKey, refreshKey]);

  const togglePin = (id: string) => {
    const next = {
      ...settings,
      hiddenRepoIds: hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id],
    };
    onSettingsChange(next); // optimistic; the save is a disk flush
    updateSettings(next).then(onSettingsChange, (e: unknown) => {
      onToast(String(e));
      onSettingsChange(settings);
    });
  };

  // Right-click on a rail item; "Remove" asks first (it only forgets the repo —
  // nothing on disk is touched).
  const [railMenu, setRailMenu] = useState<{ x: number; y: number; repo: RepoInfo } | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{
    x: number;
    y: number;
    repo: RepoInfo;
  } | null>(null);

  // Drag to reorder: pointer events, not HTML5 DnD (the Tauri webview claims drag
  // events for file drops). The rail previews `dragOrder` live; release saves it.
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const itemEls = useRef(new Map<string, HTMLButtonElement>());
  const justDragged = useRef(false);
  const railShown = dragOrder
    ? dragOrder.flatMap((id) => rail.find((r) => r.id === id) ?? [])
    : rail;
  const startDrag = (e: ReactPointerEvent, id: string) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    let order: string[] | null = null;
    const move = (ev: PointerEvent) => {
      if (!order && Math.abs(ev.clientX - startX) < 4) return; // still a click
      const others = rail.map((r) => r.id).filter((x) => x !== id);
      // New slot = how many other items' midpoints sit left of the pointer.
      const slot = others.filter((x) => {
        const b = itemEls.current.get(x)?.getBoundingClientRect();
        return b !== undefined && b.left + b.width / 2 < ev.clientX;
      }).length;
      order = [...others.slice(0, slot), id, ...others.slice(slot)];
      setDragOrder(order);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      setDragOrder(null);
    };
    const up = () => {
      stop();
      if (!order) return;
      // Swallow the click that follows the release — dispatched in this same task,
      // and only if released over a project, so the flag can't outlive it.
      justDragged.current = true;
      setTimeout(() => (justDragged.current = false));
      const ids = [...order, ...settings.repos.map((r) => r.id).filter((x) => !order!.includes(x))];
      const prev = settings;
      onSettingsChange({
        ...settings,
        repos: ids.flatMap((x) => settings.repos.find((r) => r.id === x) ?? []),
      });
      reorderRepos(ids).then(onSettingsChange, (err: unknown) => {
        onToast(String(err));
        onSettingsChange(prev);
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop); // e.g. the window loses the pointer
  };

  // Bring the active project into view on switch or on return from settings.
  useEffect(() => {
    if (activeRepo)
      itemEls.current.get(activeRepo.id)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeRepo?.id, inSettings]);

  const at = (e: MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: r.left, y: r.bottom + 4 };
  };
  const outgoing = sync.branch?.upstream ? sync.branch.ahead : 0;

  // First and always shown, as before the restyle: the popover can end up off-screen.
  const recenter = (
    <IconButton icon="recenter" label="Reset size & position" onClick={onResetWindow} />
  );

  // Settings is app-wide, not per project: only the way back, the reset, and Quit.
  if (inSettings)
    return (
      <header data-tauri-drag-region="" className="top">
        {recenter}
        <IconButton icon="back" label="Back" onClick={onToggleSettings} />
        <div data-tauri-drag-region="" className="grow self-stretch" />
        <IconButton
          icon="power"
          label="Quit Branch Visualizer"
          onClick={(e) => setQuitConfirm({ x: e.clientX, y: e.clientY })}
        />
      {quitConfirm && (
        <PromptPopover
          x={quitConfirm.x}
          y={quitConfirm.y}
          title="Quit Branch Visualizer?"
          confirmLabel="Quit"
          danger
          onClose={() => setQuitConfirm(null)}
          onConfirm={() => quitApp()}
        />
      )}
      </header>
    );

  return (
    <header data-tauri-drag-region="" className="top">
      {recenter}
      {rail.length > 0 && (
        <nav
          aria-label="Projects"
          className="projects min-w-0 overflow-x-auto [scrollbar-width:none]"
        >
          {railShown.map((r) => {
            const active = r.id === activeRepo?.id;
            const pinned = !hidden.includes(r.id);
            const st = stats[r.id];
            const dot = st?.dirty ? "orange" : st?.behind ? "sky" : null;
            return (
              <button
                key={r.id}
                ref={(el) => {
                  if (el) itemEls.current.set(r.id, el);
                  else itemEls.current.delete(r.id);
                }}
                aria-current={active ? "true" : undefined}
                title={`${r.name}${statLabel(st)}${pinned ? "" : " (not pinned)"}\n${r.path}\nDrag to reorder · right-click for options`}
                className={`repo ${dragOrder ? "cursor-grabbing" : ""} ${
                  active && !pinned ? "outline-1 -outline-offset-1 outline-ctl outline-dashed" : ""
                }`}
                onPointerDown={(e) => startDrag(e, r.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setRailMenu({ x: e.clientX, y: e.clientY, repo: r });
                }}
                onClick={() => {
                  if (!justDragged.current && !active) onSwitchRepo(r.id);
                }}
              >
                <Monogram repo={r} />
                {active ? (
                  <span className="name">{r.name}</span>
                ) : (
                  dot && <i className={`pip ${dot}`} />
                )}
              </button>
            );
          })}
        </nav>
      )}

      <div ref={menuRef} className="contents">
        <IconButton
          icon="plus"
          label="All projects"
          onClick={(e) => {
            // Read the rect now: an updater runs later (twice in Strict Mode), when
            // React has already cleared e.currentTarget.
            const pos = at(e);
            setOpen((o) => (o ? null : pos));
          }}
        />
        {open && (
          <div
            className="menu"
            style={{
              position: "fixed",
              zIndex: 50,
              top: open.y,
              left: Math.max(4, Math.min(open.x, window.innerWidth - 264)),
              width: 260,
            }}
          >
            <h3 className="meta" style={{ padding: "6px 10px" }}>
              All projects
            </h3>
            {offRail.length === 0 && (
              <p className="hint" style={{ padding: "2px 10px 6px" }}>
                {settings.repos.length === 0
                  ? "No repositories yet"
                  : "Every project is in the bar"}
              </p>
            )}
            {offRail.map((r) => (
              <div key={r.id} className="row" style={{ gap: 2 }}>
                <button
                  className="choice grow"
                  title={r.path}
                  onClick={() => {
                    setOpen(null);
                    onSwitchRepo(r.id);
                  }}
                >
                  <Monogram repo={r} />
                  <span className="ellipsis grow">{r.name}</span>
                </button>
                <button
                  className="btn tight"
                  aria-label={`Pin ${r.name} to the top bar`}
                  onClick={() => togglePin(r.id)}
                >
                  Pin
                </button>
                <IconButton
                  icon="x"
                  className="sm"
                  size={13}
                  label={`Remove ${r.name}`}
                  onClick={(e) => setRemoveTarget({ x: e.clientX, y: e.clientY, repo: r })}
                />
              </div>
            ))}
            <div className="menuLine" />
            <button
              className="choice"
              onClick={() => {
                setOpen(null);
                onAddRepo();
              }}
            >
              <Icon name="plus" size={15} />
              <span className="ellipsis grow">Add repository…</span>
            </button>
            {rail.length > 1 && (
              <p className="hint" style={{ padding: "4px 10px 6px" }}>
                Drag projects in the bar to reorder · right-click to unpin or remove
              </p>
            )}
          </div>
        )}
      </div>

      {activeRepo && branchLabel && (
        <>
          <div className="divider" />
          <button
            className="btn branch"
            title={`Working branch · ${branchLabel}`}
            onClick={onBranchMenu}
          >
            <Icon name="branch" size={15} />
            <span className="name">{branchLabel}</span>
            <Icon name="down" size={12} />
          </button>
          {outgoing > 0 && (
            <button
              className="chip green wide"
              title="Preview outgoing commits"
              onClick={onCompareUpstream}
            >
              ↑{outgoing}
            </button>
          )}
        </>
      )}

      <div data-tauri-drag-region="" className="grow self-stretch" />
      {tools}

      {activeRepo && (
        <>
          <IconButton
            icon="fetch"
            label="Fetch all remotes"
            className={`wide ${sync.busy === "fetch" ? "animate-pulse" : ""}`}
            disabled={sync.busy !== null}
            onClick={sync.doFetch}
          />
          <IconButton
            icon="pull"
            label={`Pull${branchLabel ? ` into ${branchLabel}` : ""}`}
            className={`wide ${sync.busy === "pull" ? "animate-pulse" : ""}`}
            disabled={sync.busy !== null}
            onClick={sync.doPull}
          />
          <IconButton
            icon="push"
            label={
              sync.branch
                ? `${sync.branch.upstream ? "Push" : "Publish"} ${sync.branch.name}`
                : "Push"
            }
            className={`wide ${sync.busy === "push" ? "animate-pulse" : ""}`}
            disabled={sync.busy !== null || !sync.branch}
            onClick={sync.doPush}
          />
          <div className="divider wide" />
        </>
      )}
      <IconButton
        icon="settings"
        label="Settings"
        className="wide"
        onClick={onToggleSettings}
      />
      <IconButton
        icon="ellipsis"
        label="More actions"
        className="only-medium"
        onClick={(e) => {
          const el = e.currentTarget;
          const pos = at(e);
          setMore((m) => (m ? null : { ...pos, el }));
        }}
      />

      {more && (
        <ContextMenu
          x={more.x}
          y={more.y}
          anchor={more.el}
          onClose={() => setMore(null)}
          items={[
            ...(activeRepo
              ? [
                  { label: "Fetch all remotes", onClick: sync.doFetch },
                  { label: "Pull", onClick: sync.doPull },
                  ...(sync.branch
                    ? [
                        {
                          // The ↑N chip is hidden at these widths; say the count here.
                          label: !sync.branch.upstream
                            ? `Publish ${sync.branch.name}`
                            : outgoing > 0
                              ? `Push ${outgoing} commit${outgoing === 1 ? "" : "s"}`
                              : `Push ${sync.branch.name}`,
                          meta: sync.branch.upstream && outgoing > 0 ? sync.branch.name : undefined,
                          onClick: sync.doPush,
                        },
                      ]
                    : []),
                ]
              : []),
            {
              label: "Settings",
              divider: !!activeRepo,
              onClick: onToggleSettings,
            },
          ]}
        />
      )}
      {railMenu && (
        <ContextMenu
          x={railMenu.x}
          y={railMenu.y}
          onClose={() => setRailMenu(null)}
          items={[
            {
              label: hidden.includes(railMenu.repo.id) ? "Pin to top bar" : "Unpin from top bar",
              onClick: () => {
                const { repo } = railMenu;
                togglePin(repo.id);
                if (!hidden.includes(repo.id) && repo.id === activeRepo?.id)
                  onToast(`Unpinned — ${repo.name} moves to the + menu when you switch away`);
              },
            },
            {
              label: "Remove…",
              danger: true,
              onClick: () => setRemoveTarget(railMenu),
            },
          ]}
        />
      )}
      {removeTarget && (
        <PromptPopover
          x={removeTarget.x}
          y={removeTarget.y}
          title={`Remove ${removeTarget.repo.name}? Files on disk stay.`}
          confirmLabel="Remove"
          danger
          onClose={() => setRemoveTarget(null)}
          onConfirm={async () => {
            const next = await removeRepo(removeTarget.repo.id);
            onToast(`Removed ${removeTarget.repo.name}`);
            onSettingsChange(next);
          }}
        />
      )}
    </header>
  );
}

/** Status bar: focused worktree, sync state, last fetch. */
export function Footer({
  path,
  branchLabel,
  onBranchMenu,
  onWorktrees,
  sync,
  onSync,
  onSettings,
}: {
  path: string | null;
  branchLabel: string | null;
  onBranchMenu: (e: MouseEvent<HTMLElement>) => void;
  onWorktrees: () => void;
  sync: Sync;
  /** Ahead/behind clicked: compare with the upstream (push when unpublished). */
  onSync: () => void;
  onSettings: () => void;
}) {
  const text = syncText(sync.branch);
  const b = sync.branch;
  return (
    <footer className="foot">
      {path && (
        <button
          className="trail not-small"
          title={`Focused worktree · ${path}`}
          onClick={onWorktrees}
        >
          <Icon name="folder" size={13} />
          <span className="name">{tildePath(path)}</span>
        </button>
      )}
      {branchLabel && (
        <button
          className="trail only-small"
          title={`Working branch · ${branchLabel}`}
          onClick={onBranchMenu}
        >
          <Icon name="branch" size={13} />
          <span className="name">{branchLabel}</span>
        </button>
      )}
      {text && b && (
        <button
          className={`footsync ${b.upstream ? "green" : "sky"}`}
          title={
            b.upstream
              ? `${b.ahead} to push, ${b.behind} to pull · ${b.upstream}`
              : `Publish ${b.name} to origin`
          }
          onClick={b.upstream ? onSync : sync.doPush}
        >
          {text}
        </button>
      )}
      <div className="grow" />
      <button
        disabled={sync.busy !== null}
        title={
          sync.fetchedAt
            ? `Fetch all remotes · fetched ${relTime(Math.floor(sync.fetchedAt / 1000))} ago`
            : "Fetch all remotes"
        }
        onClick={sync.doFetch}
      >
        <Icon name="fetch" size={12} />
        {sync.busy === "fetch"
          ? "Fetching…"
          : sync.fetchedAt
            ? (() => {
                const t = relTime(Math.floor(sync.fetchedAt / 1000));
                return (
                  <>
                    <span className="not-small">Fetched</span>
                    {t === "now" ? "just now" : `${t} ago`}
                  </>
                );
              })()
            : "Fetch"}
      </button>
      <IconButton
        icon="settings"
        label="Settings"
        className="only-small sm"
        size={14}
        onClick={onSettings}
      />
    </footer>
  );
}
