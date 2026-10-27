import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { fetchRepo, pullRepo, quitApp, type RepoInfo, type Settings } from "../lib/ipc";
import { PromptPopover, useDismiss } from "./ContextMenu";

function ChevronDownIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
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
  const switcherRef = useRef<HTMLDivElement>(null);
  useDismiss(switcherRef, () => setOpen(false));
  // Project tabs are opt-in (⌘/Ctrl-click in the menu). ponytail: session-only, not persisted.
  const [tabIds, setTabIds] = useState<string[]>([]);
  const tabs = tabIds.flatMap((id) => settings.repos.find((r) => r.id === id) ?? []);
  // Drop tabs of removed repos so a re-added repo (same path id) doesn't come back as a tab.
  useEffect(() => {
    setTabIds((ids) => {
      const next = ids.filter((id) => settings.repos.some((r) => r.id === id));
      return next.length === ids.length ? ids : next;
    });
  }, [settings.repos]);
  // Bring the active tab into view on switch, when it's opened, or on return from settings.
  const activeTabRef = useRef<HTMLSpanElement>(null);
  const activeTabOpen = !!activeRepo && tabIds.includes(activeRepo.id);
  useEffect(() => {
    activeTabRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeRepo?.id, activeTabOpen, inSettings]);
  const tabsRef = useRef<HTMLElement>(null);
  const previousTabCount = useRef(0);
  useEffect(() => {
    if (tabs.length > previousTabCount.current) {
      tabsRef.current?.lastElementChild?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    previousTabCount.current = tabs.length;
  }, [tabs.length]);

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

      {!inSettings && (
        // Not `relative`: the menu anchors to the header so it fits the narrow popover.
        <div ref={switcherRef} className="min-w-0 shrink-[0.5]">
        <button
          className={`flex max-w-[180px] min-w-0 items-center gap-1.5 rounded px-1.5 py-1 text-[13px] font-medium hover:bg-hover ${focusRing}`}
          aria-expanded={open}
          title={activeRepo?.path}
          onClick={() => setOpen((o) => !o)}
        >
          <span className="truncate">{activeRepo ? activeRepo.name : "No repository"}</span>
          <span className="shrink-0 text-faint">
            <ChevronDownIcon />
          </span>
        </button>
        {open && (
          <div className="absolute top-full left-2 z-50 mt-1 w-64 max-w-[calc(100%-1rem)] rounded-md border border-edge bg-panel py-1 shadow-xl shadow-black/20">
            {settings.repos.length === 0 && (
              <div className="px-3 py-1.5 text-[11px] text-faint">No repositories yet</div>
            )}
            {settings.repos.map((r) => (
              <button
                key={r.id}
                className="block w-full px-3 py-1.5 text-left hover:bg-hover"
                onClick={(e) => {
                  // ⌘/Ctrl-click opens a tab in the background and keeps the menu open.
                  if (e.metaKey || e.ctrlKey) {
                    setTabIds((ids) => (ids.includes(r.id) ? ids : [...ids, r.id]));
                    return;
                  }
                  setOpen(false);
                  if (r.id !== activeRepo?.id) onSwitchRepo(r.id);
                }}
              >
                <div
                  className={`truncate text-[12px] ${
                    r.id === activeRepo?.id
                      ? "font-semibold text-accent"
                      : "text-fg"
                  }`}
                >
                  {r.name}
                </div>
                <div className="truncate text-[10px] text-faint">{r.path}</div>
              </button>
            ))}
            <div className="my-1 border-t border-edge" />
            <button
              className="block w-full px-3 py-1.5 text-left text-[12px] text-accent hover:bg-hover"
              onClick={() => {
                setOpen(false);
                onAddRepo();
              }}
            >
              Add repository…
            </button>
            {settings.repos.length > 0 && (
              <div className="px-3 pt-0.5 pb-1 text-[10px] text-faint">⌘/Ctrl-click to open a tab</div>
            )}
          </div>
        )}
        </div>
      )}

      {!inSettings && tabs.length > 0 && (
        <nav
          ref={tabsRef}
          aria-label="Open projects"
          className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
        >
          {tabs.map((r) => {
            const active = r.id === activeRepo?.id;
            return (
              <span
                key={r.id}
                ref={active ? activeTabRef : undefined}
                className={`flex shrink-0 items-center rounded text-[11px] font-medium ${
                  active ? "bg-accent-soft text-accent" : "bg-panel2 text-muted"
                }`}
              >
                <button
                  aria-current={active ? "true" : undefined}
                  title={r.path}
                  className={`max-w-[120px] truncate rounded py-0.5 pr-1 pl-1.5 hover:text-fg ${focusRing}`}
                  onClick={() => {
                    if (!active) onSwitchRepo(r.id);
                  }}
                >
                  {r.name}
                </button>
                <button
                  aria-label={`Close ${r.name} tab`}
                  title={`Close tab (${r.path})`}
                  className={`rounded py-0.5 pr-1.5 pl-0.5 opacity-70 hover:opacity-100 ${focusRing}`}
                  onClick={() => setTabIds((ids) => ids.filter((id) => id !== r.id))}
                >
                  ✕
                </button>
              </span>
            );
          })}
        </nav>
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
