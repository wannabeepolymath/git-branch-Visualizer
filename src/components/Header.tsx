import { useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  fetchRepo,
  getBranches,
  getStatus,
  pullRepo,
  quitApp,
  removeRepo,
  reorderRepos,
  updateSettings,
  type RepoInfo,
  type Settings,
} from "../lib/ipc";
import { ContextMenu, PromptPopover, useDismiss } from "./ContextMenu";

function PlusIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

// Fixed hues (not theme tokens) so a project keeps its colour across themes.
const MONO_COLORS = ["#8b8cf6", "#4ade80", "#fbbf24", "#f472b6", "#60a5fa", "#c4a2f5", "#fb923c", "#2dd4bf"];

function Monogram({ repo, dim = false }: { repo: RepoInfo; dim?: boolean }) {
  let h = 0;
  for (const c of repo.id) h = (h * 31 + c.charCodeAt(0)) | 0;
  const words = repo.name.split(/[-_. ]+/).filter(Boolean);
  const text = (words.length > 1 ? words[0][0] + words[1][0] : repo.name.slice(0, 2)).toUpperCase();
  return (
    <span
      className={`flex size-5 shrink-0 items-center justify-center rounded-[5px] text-[10px] font-bold text-[#0e1016] transition-opacity ${
        dim ? "opacity-55 group-hover:opacity-100" : ""
      }`}
      style={{ background: MONO_COLORS[Math.abs(h) % MONO_COLORS.length] }}
    >
      {text}
    </span>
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

function RefreshIcon({ spinning }: { spinning: boolean }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={spinning ? "animate-spin" : undefined}
    >
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

function PullIcon({ spinning }: { spinning: boolean }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={spinning ? "animate-pulse" : undefined}
    >
      <path d="M12 5v13" />
      <path d="m6 12 6 6 6-6" />
    </svg>
  );
}

function PanelLeftIcon({ open }: { open: boolean }) {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <path d="M9 3v18" />
      {open && <rect width="3" height="12" x="4.5" y="6" rx="1" fill="currentColor" stroke="none" />}
    </svg>
  );
}

function BackIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

function RecenterIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </svg>
  );
}

function PowerIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2v10" />
      <path d="M18.4 6.6a9 9 0 1 1-12.77.04" />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

const focusRing =
  "focus-visible:ring-1 focus-visible:ring-accent focus-visible:outline-none focus-visible:ring-inset";

const iconBtn =
  "flex size-6 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent";

function IconButton({
  label,
  active = false,
  disabled = false,
  tipLeft = false,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  tipLeft?: boolean; // align tooltip to the left edge (for buttons near the window's left)
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <button
      className={`group relative ${iconBtn} ${active ? "bg-hover text-fg" : ""}`}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
      <span
        className={`pointer-events-none absolute top-full ${tipLeft ? "left-0" : "right-0"} z-50 mt-1 hidden rounded bg-fg px-1.5 py-0.5 text-[10px] whitespace-nowrap text-surface group-hover:block`}
      >
        {label}
      </span>
    </button>
  );
}

export function Header({
  settings,
  activeRepo,
  inSettings,
  sidebarVisible,
  onToggleSidebar,
  onSwitchRepo,
  onAddRepo,
  onToggleSettings,
  onChanged,
  onToast,
  onResetWindow,
  worktreeArg,
  commitSearch,
  onCommitSearch,
  refreshKey,
  onSettingsChange,
}: {
  settings: Settings;
  activeRepo: RepoInfo | null;
  inSettings: boolean;
  sidebarVisible: boolean;
  onToggleSidebar: () => void;
  onSwitchRepo: (repoId: string) => void;
  onAddRepo: () => void;
  onToggleSettings: () => void;
  onChanged: () => void;
  onToast: (msg: string) => void;
  onResetWindow: () => void;
  /** Focused worktree path for pull; undefined = the repo's main worktree. */
  worktreeArg?: string;
  commitSearch: string;
  onCommitSearch: (q: string) => void;
  /** Bumps on every app refresh (incl. window reopen); re-reads rail status. */
  refreshKey: number;
  onSettingsChange: (s: Settings) => void;
}) {
  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const closeSearch = () => {
    onCommitSearch("");
    setSearchOpen(false);
  };
  const [fetching, setFetching] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [quitConfirm, setQuitConfirm] = useState<{ x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useDismiss(menuRef, () => setOpen(false));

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
          const dirty = new Set([...st.staged, ...st.unstaged].map((f) => f.path)).size;
          setStats((s) => ({ ...s, [id]: { dirty, behind: cur?.behind ?? 0, ahead: cur?.ahead ?? 0 } }));
        },
        () => {}, // a repo that vanished just shows no dot
      );
    }
    return () => {
      dead = true;
    };
  }, [railKey, refreshKey]);

  const togglePin = (id: string) => {
    const next = { ...settings, hiddenRepoIds: hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id] };
    onSettingsChange(next); // optimistic; the save is a disk flush
    updateSettings(next).then(onSettingsChange, (e: unknown) => {
      onToast(String(e));
      onSettingsChange(settings);
    });
  };

  // Right-click on a rail item; "Remove" asks first (it only forgets the repo —
  // nothing on disk is touched).
  const [railMenu, setRailMenu] = useState<{ x: number; y: number; repo: RepoInfo } | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{ x: number; y: number; repo: RepoInfo } | null>(null);

  // Drag to reorder: pointer events, not HTML5 DnD (the Tauri webview claims drag
  // events for file drops). The rail previews `dragOrder` live; release saves it.
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const itemEls = useRef(new Map<string, HTMLButtonElement>());
  const justDragged = useRef(false);
  const railShown = dragOrder ? dragOrder.flatMap((id) => rail.find((r) => r.id === id) ?? []) : rail;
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
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDragOrder(null);
      if (!order) return;
      justDragged.current = true; // swallow the click that follows the release
      const ids = [...order, ...settings.repos.map((r) => r.id).filter((x) => !order!.includes(x))];
      const prev = settings;
      onSettingsChange({ ...settings, repos: ids.flatMap((x) => settings.repos.find((r) => r.id === x) ?? []) });
      reorderRepos(ids).then(onSettingsChange, (err: unknown) => {
        onToast(String(err));
        onSettingsChange(prev);
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // Bring the active project into view on switch or on return from settings.
  useEffect(() => {
    if (activeRepo) itemEls.current.get(activeRepo.id)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeRepo?.id, inSettings]);

  const doFetch = () => {
    if (!activeRepo || fetching) return;
    setFetching(true);
    fetchRepo(activeRepo.id)
      .then((changed) => {
        onToast(changed ? "Fetched" : "Everything up to date");
        onChanged();
      })
      .catch((e: unknown) => onToast(String(e)))
      .finally(() => setFetching(false));
  };

  const doPull = () => {
    if (!activeRepo || pulling) return;
    setPulling(true);
    pullRepo(activeRepo.id, worktreeArg)
      .then((pulled) => {
        onToast(pulled ? "Pulled" : "Already up to date");
        onChanged();
      })
      .catch((e: unknown) => onToast(String(e)))
      .finally(() => setPulling(false));
  };

  return (
    <header
      data-tauri-drag-region=""
      className="relative flex h-10 shrink-0 items-center gap-1 border-b border-edge px-2"
    >
      <IconButton label="Reset size & position" tipLeft onClick={onResetWindow}>
        <RecenterIcon />
      </IconButton>

      {inSettings ? (
        <IconButton label="Back" tipLeft onClick={onToggleSettings}>
          <BackIcon />
        </IconButton>
      ) : (
        <IconButton
          label={sidebarVisible ? "Hide branch panel" : "Show branch panel"}
          tipLeft
          disabled={!activeRepo}
          onClick={onToggleSidebar}
        >
          <PanelLeftIcon open={sidebarVisible} />
        </IconButton>
      )}

      {!inSettings && rail.length > 0 && (
        <nav aria-label="Projects" className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {railShown.map((r) => {
            const active = r.id === activeRepo?.id;
            const pinned = !hidden.includes(r.id);
            const st = stats[r.id];
            const dot = st?.dirty ? "bg-warn" : st?.behind ? "bg-accent" : null;
            return (
              <button
                key={r.id}
                ref={(el) => {
                  if (el) itemEls.current.set(r.id, el);
                  else itemEls.current.delete(r.id);
                }}
                aria-current={active ? "true" : undefined}
                title={`${r.name}${statLabel(st)}${pinned ? "" : " (not pinned)"}\n${r.path}\nDrag to reorder · right-click for options`}
                className={`group relative flex h-[26px] shrink-0 items-center gap-1.5 rounded-md p-[3px] ${
                  active
                    ? `bg-panel2 pr-2 ${pinned ? "ring-1 ring-edge ring-inset" : "outline-1 -outline-offset-1 outline-muted outline-dashed"}`
                    : "hover:bg-hover"
                } ${dragOrder ? "cursor-grabbing" : ""} ${focusRing}`}
                onPointerDown={(e) => startDrag(e, r.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setRailMenu({ x: e.clientX, y: e.clientY, repo: r });
                }}
                onClick={() => {
                  if (justDragged.current) {
                    justDragged.current = false;
                    return;
                  }
                  if (!active) onSwitchRepo(r.id);
                }}
              >
                <Monogram repo={r} dim={!active} />
                {active && <span className="max-w-[110px] truncate text-[12px] font-semibold">{r.name}</span>}
                {!active && dot && (
                  <span className={`absolute top-0 left-[19px] size-[7px] rounded-full ring-2 ring-surface ${dot}`} />
                )}
              </button>
            );
          })}
        </nav>
      )}

      {!inSettings && (
        // Not `relative`: the menu anchors to the header so it fits the narrow popover.
        <div ref={menuRef} className="shrink-0">
          <button
            aria-label="All projects"
            title="All projects"
            aria-expanded={open}
            className={`flex size-[26px] items-center justify-center rounded-md border border-dashed border-edge text-faint hover:border-muted hover:text-fg ${focusRing}`}
            onClick={() => setOpen((o) => !o)}
          >
            <PlusIcon />
          </button>
          {open && (
            <div className="absolute top-full right-2 z-50 mt-1 w-64 max-w-[calc(100%-1rem)] rounded-md border border-edge bg-panel py-1 shadow-xl shadow-black/20">
              <div className="px-3 pt-1 pb-0.5 text-[10px] tracking-wider text-faint uppercase">All projects</div>
              {offRail.length === 0 && (
                <div className="px-3 py-1.5 text-[11px] text-faint">
                  {settings.repos.length === 0 ? "No repositories yet" : "Every project is in the bar"}
                </div>
              )}
              {offRail.map((r) => (
                <div key={r.id} className="flex items-center gap-0.5 pr-1.5 hover:bg-hover">
                  <button
                    className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-3 text-left"
                    title={r.path}
                    onClick={() => {
                      setOpen(false);
                      onSwitchRepo(r.id);
                    }}
                  >
                    <Monogram repo={r} />
                    <span className="min-w-0">
                      <span className="block truncate text-[12px] text-fg">{r.name}</span>
                      <span className="block truncate text-[10px] text-faint">{r.path}</span>
                    </span>
                  </button>
                  <button
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] text-faint hover:bg-hover hover:text-fg ${focusRing}`}
                    aria-label={`Pin ${r.name} to the top bar`}
                    onClick={() => togglePin(r.id)}
                  >
                    Pin
                  </button>
                  <button
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] text-faint hover:bg-hover hover:text-del ${focusRing}`}
                    aria-label={`Remove ${r.name}`}
                    title="Remove from Branch Visualizer"
                    onClick={(e) => setRemoveTarget({ x: e.clientX, y: e.clientY, repo: r })}
                  >
                    ✕
                  </button>
                </div>
              ))}
              <div className="my-1 border-t border-edge" />
              <button
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-accent hover:bg-hover"
                onClick={() => {
                  setOpen(false);
                  onAddRepo();
                }}
              >
                <PlusIcon /> Add repository…
              </button>
              {rail.length > 1 && (
                <div className="px-3 pt-0.5 pb-1 text-[10px] text-faint">
                  Drag projects in the bar to reorder · right-click to unpin or remove
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div data-tauri-drag-region="" className="h-full min-w-3 flex-1" />

      {inSettings && (
        <IconButton
          label="Quit Branch Visualizer"
          onClick={(e) => setQuitConfirm({ x: e.clientX, y: e.clientY })}
        >
          <PowerIcon />
        </IconButton>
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

      {!inSettings && (
        <>
          {searchOpen ? (
            <div className="flex h-7 w-72 min-w-0 shrink items-center gap-1.5 rounded border border-edge bg-panel2 px-2 text-faint focus-within:border-accent">
              <SearchIcon />
              <input
                autoFocus
                value={commitSearch}
                onChange={(e) => onCommitSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") closeSearch();
                }}
                // Collapse back to the icon only when there's nothing to keep showing.
                onBlur={() => {
                  if (commitSearch === "") setSearchOpen(false);
                }}
                placeholder="Message or hash…"
                aria-label="Search commits"
                className="min-w-0 flex-1 bg-transparent text-[12px] text-fg outline-none placeholder:text-faint"
              />
              {commitSearch !== "" && (
                <button
                  aria-label="Clear search"
                  onMouseDown={(e) => e.preventDefault()} // keep focus in the input
                  onClick={closeSearch}
                  className="shrink-0 text-[11px] leading-none hover:text-fg"
                >
                  ✕
                </button>
              )}
            </div>
          ) : (
            <IconButton label="Search commits" disabled={!activeRepo} onClick={() => setSearchOpen(true)}>
              <SearchIcon />
            </IconButton>
          )}
          <IconButton label="Fetch" disabled={!activeRepo || fetching} onClick={doFetch}>
            <RefreshIcon spinning={fetching} />
          </IconButton>
          <IconButton label="Pull" disabled={!activeRepo || pulling} onClick={doPull}>
            <PullIcon spinning={pulling} />
          </IconButton>
          <IconButton label="Settings" active={inSettings} onClick={onToggleSettings}>
            <GearIcon />
          </IconButton>
        </>
      )}
    </header>
  );
}
