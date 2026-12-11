import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  addRepo,
  getBranches,
  getPlatformInfo,
  getWorktrees,
  getSettings,
  openWorktree,
  normalizeTheme,
  onRepoChanged,
  onTrayMenu,
  onWindowShown,
  pickRepoFolder,
  recenterWindow,
  setActiveRepo,
  type BranchInfo,
  type PlatformInfo,
  type Settings,
  type WorktreeInfo,
} from "./lib/ipc";
import { BranchPane } from "./components/BranchPane";
import { ChangesView, changeCount, useWorkingStatus } from "./components/ChangesView";
import { CommitGraph } from "./components/CommitGraph";
import { CompareView, defaultBase } from "./components/CompareView";
import { Footer, Header, useBranchMenu, useSync } from "./components/Header";
import { ContextMenu } from "./components/ContextMenu";
import { Icon, type IconName } from "./components/Icon";
import { ReviewsView, useReviews } from "./components/ReviewsView";
import { WorktreesView } from "./components/WorktreesView";
import { SettingsView } from "./components/SettingsView";
import { Toast, useToast } from "./components/Toast";

const DEFAULT_SIDEBAR_WIDTH = 168;

const TABS = [
  ["history", "History", "graph"],
  ["changes", "Changes", "changes"],
  ["compare", "Compare", "compare"],
  ["worktrees", "Worktrees", "worktrees"],
  ["reviews", "Reviews", "reviews"],
] as const satisfies readonly (readonly [string, string, IconName])[];
type Tab = (typeof TABS)[number][0];
const savedTab = (): Tab => {
  const t = localStorage.getItem("bv.tab");
  return TABS.some(([id]) => id === t) ? (t as Tab) : "history";
};

// ponytail: JSON compare; ~1 ms for 1,000 branches, far less than re-rendering them.
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [platform, setPlatform] = useState<PlatformInfo | null>(null);
  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [worktrees, setWorktrees] = useState<WorktreeInfo[]>([]);
  // Path of the worktree the app is acting on. "" means "not yet resolved" — the
  // worktrees fetch defaults it to the main worktree and self-heals if it vanishes.
  const [focusedWorktree, setFocusedWorktree] = useState<string>("");
  // Worktree to focus once the project being switched to has listed it.
  const pendingFocus = useRef<{ repoId: string; path: string } | null>(null);
  const [selectedRefs, setSelectedRefs] = useState<string[]>([]);
  // Refs picked in Compare; null = defaults (main ← the focused branch).
  const [comparePair, setComparePair] = useState<{ base: string; head: string } | null>(null);
  const [view, setView] = useState<"main" | "settings">("main");
  const [tab, setTabState] = useState<Tab>(savedTab);
  const setTab = useCallback((t: Tab) => {
    localStorage.setItem("bv.tab", t);
    setTabState(t);
  }, []);
  // Tray "Check for updates" signal. A counter, not a flag, so every click re-checks.
  const [checkUpdates, setCheckUpdates] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const [commitSearch, setCommitSearch] = useState(""); // typed in Header, applied by CommitGraph
  const [showSidebar, setShowSidebar] = useState(() => localStorage.getItem("bv.sidebar") !== "0");
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const n = Number(localStorage.getItem("bv.sidebarWidth"));
    return Number.isFinite(n) && n >= 120 ? n : DEFAULT_SIDEBAR_WIDTH;
  });
  const startSidebarResize = (e: ReactMouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const move = (ev: MouseEvent) => {
      const max = Math.round(window.innerWidth * 0.7);
      setSidebarWidth(Math.min(Math.max(startW + ev.clientX - startX, 120), max));
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      setSidebarWidth((w) => {
        localStorage.setItem("bv.sidebarWidth", String(w));
        return w;
      });
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  const toggleSidebar = useCallback(
    () =>
      setShowSidebar((v) => {
        localStorage.setItem("bv.sidebar", v ? "0" : "1");
        return !v;
      }),
    [],
  );
  const { toast, show } = useToast();
  // Reset button: restore window size/position AND the branch panel width to defaults.
  const resetWindow = useCallback(() => {
    setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
    localStorage.setItem("bv.sidebarWidth", String(DEFAULT_SIDEBAR_WIDTH));
    recenterWindow().catch((e: unknown) => show(String(e)));
  }, [show]);

  const activeRepo = settings?.repos.find((r) => r.id === settings.activeRepoId) ?? null;
  const repoId = activeRepo?.id ?? null;
  const repoPath = activeRepo?.path ?? null; // the worktree the backend acts on by default
  const repoIdRef = useRef<string | null>(null);
  repoIdRef.current = repoId;

  // Reset per-repo state during render (not in an effect) so no render ever pairs
  // the new repoId with the previous repo's worktree — that stale pair makes the
  // backend reject the worktree with "not a worktree of this repo".
  const [prevRepoId, setPrevRepoId] = useState(repoId);
  if (repoId !== prevRepoId) {
    setPrevRepoId(repoId);
    setSelectedRefs([]);
    setComparePair(null);
    setFocusedWorktree(""); // re-defaults to the new repo's main worktree on next fetch
  }

  // When the last refresh was triggered (unix ms). A watcher event for a change
  // seen before this is already covered — typically the echo of the app's own
  // action, which refreshes immediately and then hears its writes 300 ms later.
  const lastRefreshAt = useRef(0);
  const refresh = useCallback(() => {
    lastRefreshAt.current = Date.now();
    setRefreshKey((k) => k + 1);
  }, []);

  // The worktree the app acts on. Pass undefined when it's the main worktree so
  // backend commands use the repo path directly and skip worktree validation.
  const worktreeArg = focusedWorktree && focusedWorktree !== repoPath ? focusedWorktree : undefined;

  const {
    status: workStatus,
    error: workStatusError,
    reload: reloadStatus,
  } = useWorkingStatus(repoId, worktreeArg, refreshKey, show);
  const dirtyCount = changeCount(workStatus);
  const focusedTree = worktrees.find((w) => w.path === focusedWorktree);
  const focusedBranch = focusedTree?.branch ?? null;
  const focusedBranchInfo = branches.find((b) => !b.isRemote && b.name === focusedBranch) ?? null;
  const branchLabel = focusedBranch ?? (focusedTree ? focusedTree.head.slice(0, 7) : null);
  const sync = useSync(repoId, worktreeArg, focusedBranchInfo, refresh, show);
  const branchMenu = useBranchMenu(repoId, branches, focusedBranch, worktreeArg, refresh, show);
  const [openIn, setOpenIn] = useState<{ x: number; y: number } | null>(null);
  const reviews = useReviews(repoId, refreshKey, show);
  const { mark: markReviewed } = reviews;
  const markFocusedReviewed = useCallback(
    (hash: string) => {
      if (focusedBranch)
        markReviewed(focusedBranch, hash).catch((e: unknown) =>
          show(e instanceof Error ? e.message : String(e)),
        );
    },
    [focusedBranch, markReviewed, show],
  );
  const compareBase = comparePair?.base ?? defaultBase(branches);
  // A detached focused worktree: its own commit. "HEAD" would resolve in the
  // repo's main worktree, which is not what the user is looking at.
  const focusedRef =
    focusedBranch ?? worktrees.find((w) => w.path === focusedWorktree)?.head ?? "HEAD";
  const compareHead = comparePair?.head ?? focusedRef;
  const openCompare = useCallback(
    (base: string, head: string) => {
      setComparePair({ base, head });
      setView("main");
      setTab("compare");
    },
    [setTab],
  );
  const compareUpstream = () => {
    if (focusedBranchInfo?.upstream)
      openCompare(focusedBranchInfo.upstream, focusedBranchInfo.name);
  };

  // null clears to "all branches". additive (⌘/Ctrl-click) toggles a ref in the set; plain click focuses one.
  const selectRef = useCallback((ref: string | null, additive: boolean) => {
    if (ref === null) return setSelectedRefs([]);
    setSelectedRefs((cur) => {
      if (!additive) return [ref];
      return cur.includes(ref) ? cur.filter((r) => r !== ref) : [...cur, ref];
    });
  }, []);

  useEffect(() => {
    getSettings()
      .then(setSettings)
      .catch((e: unknown) => show(String(e)));
  }, [show]);

  // Platform: fetched once (nothing in it changes while the app runs) and mirrored
  // onto <html> as `data-platform`, which index.css uses to round the corners on macOS.
  useEffect(() => {
    getPlatformInfo()
      .then((p) => {
        setPlatform(p);
        document.documentElement.setAttribute("data-platform", p.platform);
      })
      .catch((e: unknown) => {
        show(String(e));
        // The render gate below waits on `platform`, so leaving it null on failure
        // would hang the whole app on its loading state. Nothing here is load-bearing
        // — one Settings row, and the unwritten attribute leaves the corners square,
        // the shape that can't paint black — so degrade to the permissive values and
        // let the toast report the failure.
        setPlatform({ platform: "macos", shortcutSupported: true, canSelfUpdate: true });
      });
  }, [show]);

  // Theme: each visual identity is a full palette selected by `data-theme` on <html>.
  const theme = normalizeTheme(settings?.theme ?? "midnight");
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    if (!repoId) {
      setBranches([]);
      return;
    }
    let live = true;
    getBranches(repoId)
      .then((b) => {
        if (!live) return;
        // Keep the old array when nothing changed, so the (memoized) branch list
        // doesn't re-render on every refresh.
        setBranches((cur) => (sameJson(cur, b) ? cur : b));
        // Drop refs whose branch is gone (deleted or renamed). Otherwise the graph
        // keeps filtering on a dead name — every refresh fails with a git fatal
        // while still rendering the old commits, and no sidebar row is highlighted
        // to show what the stuck filter even is.
        const names = new Set(b.map((x) => x.name));
        setSelectedRefs((cur) =>
          cur.every((r) => names.has(r)) ? cur : cur.filter((r) => names.has(r)),
        );
      })
      .catch((e: unknown) => show(String(e)));
    return () => {
      live = false;
    };
  }, [repoId, refreshKey, settings?.showRemoteBranches, show]);

  useEffect(() => {
    if (!repoId) {
      setWorktrees([]);
      return;
    }
    let live = true;
    getWorktrees(repoId)
      .then((ws) => {
        if (!live) return;
        setWorktrees((cur) => (sameJson(cur, ws) ? cur : ws));
        // A worktree picked in another project (Worktrees tab) wins once it's listed.
        // Consumed by this project's first listing either way, so a worktree that
        // never shows up can't hijack focus on a later visit.
        const want = pendingFocus.current;
        if (want?.repoId === repoId) {
          pendingFocus.current = null;
          if (ws.some((w) => w.path === want.path)) {
            setFocusedWorktree(want.path);
            return;
          }
        }
        // Default focus to the registered worktree; self-heal if focus is gone.
        setFocusedWorktree((cur) =>
          ws.some((w) => w.path === cur)
            ? cur
            : (ws.find((w) => w.path === repoPath)?.path ??
              ws.find((w) => w.isMain)?.path ??
              ws[0]?.path ??
              ""),
        );
      })
      .catch((e: unknown) => show(String(e)));
    return () => {
      live = false;
    };
  }, [repoId, repoPath, refreshKey, show]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let dead = false;
    void onRepoChanged((changedId, changedAt) => {
      if (changedId !== repoIdRef.current) return;
      // Skip the echo of a refresh that already ran: changes seen shortly before it.
      // Only within a few seconds, and once per refresh — the stamp is the backend's
      // clock, and after a clock step back a plain `changedAt < lastRefreshAt` would
      // keep dropping real changes.
      const lag = lastRefreshAt.current - changedAt;
      if (lag > 0 && lag < 5000) {
        lastRefreshAt.current = 0;
        return;
      }
      refresh();
    }).then((f) => {
      if (dead) f();
      else unlisten = f;
    });
    return () => {
      dead = true;
      unlisten?.();
    };
  }, [refresh]);

  // Reopening the popover must re-read the repo: the window is hidden, not
  // destroyed, so without this nothing re-renders — relative times stay frozen at
  // whatever they were when it was last closed, and working-tree edits (which the
  // .git watcher never sees) never show up at all.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let dead = false;
    void onWindowShown(refresh).then((f) => {
      if (dead) f();
      else unlisten = f;
    });
    return () => {
      dead = true;
      unlisten?.();
    };
  }, [refresh]);

  // Linux tray menu. Rust has already shown the window by the time this fires, so
  // "settings" only needs the view switch; "updates" also has to reach the check
  // itself, or the item is a label that opens a panel and does nothing. "show"
  // needs nothing further, and "quit" never arrives here — Rust exits on it directly.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let dead = false;
    void onTrayMenu((item) => {
      if (item === "settings" || item === "updates") setView("settings");
      if (item === "updates") setCheckUpdates((n) => n + 1);
    }).then((f) => {
      if (dead) f();
      else unlisten = f;
    });
    return () => {
      dead = true;
      unlisten?.();
    };
  }, []);

  const addRepository = useCallback(async () => {
    try {
      const path = await pickRepoFolder();
      if (!path) return;
      const repo = await addRepo(path);
      setSettings(await setActiveRepo(repo.id));
      setView("main");
    } catch (e) {
      show(String(e));
    }
  }, [show]);

  const switchRepo = useCallback(
    async (id: string) => {
      // Switch on screen now; the backend persists (a disk flush) in the meantime.
      setSettings((s) => (s ? { ...s, activeRepoId: id } : s));
      try {
        setSettings(await setActiveRepo(id));
      } catch (e) {
        show(String(e));
        getSettings().then(setSettings, () => {}); // undo the optimistic switch
      }
    },
    [show],
  );

  const goToWorktree = useCallback(
    (id: string, path: string, changes: boolean) => {
      if (id === repoIdRef.current) setFocusedWorktree(path);
      else {
        pendingFocus.current = { repoId: id, path };
        void switchRepo(id);
      }
      if (changes) setTab("changes");
    },
    [switchRepo, setTab],
  );

  if (!settings || !platform) {
    return (
      <main className="window grid place-items-center">
        <span className="meta">Loading…</span>
      </main>
    );
  }

  return (
    <main className="window shell">
      <Header
        settings={settings}
        activeRepo={activeRepo}
        inSettings={view === "settings"}
        sidebarVisible={showSidebar}
        onToggleSidebar={toggleSidebar}
        onSwitchRepo={(id) => void switchRepo(id)}
        onAddRepo={() => void addRepository()}
        onToggleSettings={() => setView((v) => (v === "settings" ? "main" : "settings"))}
        onToast={show}
        onResetWindow={resetWindow}
        commitSearch={commitSearch}
        onCommitSearch={(q) => {
          setCommitSearch(q);
          if (q) setTab("history");
        }}
        refreshKey={refreshKey}
        onSettingsChange={setSettings}
        branchLabel={branchLabel}
        onBranchMenu={branchMenu.open}
        sync={sync}
        onCompareUpstream={compareUpstream}
      />
      {activeRepo && (
        <nav aria-label="Workspace" className="nav">
          {TABS.map(([id, label, icon]) => (
            <button
              key={id}
              className="route"
              aria-current={view === "main" && tab === id ? "page" : undefined}
              onClick={() => {
                setView("main");
                setTab(id);
              }}
            >
              <Icon name={icon} size={15} />
              {label}
              {id === "changes" && dirtyCount > 0 && <span className="count">{dirtyCount}</span>}
              {id === "reviews" && reviews.newTotal > 0 && (
                <span className="count sky">{reviews.newTotal}</span>
              )}
            </button>
          ))}
          <div className="grow" />
          {focusedWorktree && settings.openTargets.length > 0 && (
            <button
              className="btn not-small"
              title="Open worktree in…"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setOpenIn({ x: r.right - 232, y: r.bottom + 4 });
              }}
            >
              <Icon name="terminal" size={15} />
              Open in
              <Icon name="down" size={13} />
            </button>
          )}
        </nav>
      )}
      {view === "settings" ? (
        <SettingsView
          settings={settings}
          platform={platform}
          checkUpdates={checkUpdates}
          onSettingsChange={setSettings}
          onAddRepo={() => void addRepository()}
          onToast={show}
        />
      ) : !activeRepo ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          <div className="text-center">
            <div className="text-[13px] font-medium text-muted">No repository yet</div>
            <div className="mt-0.5 text-[11px] text-faint">
              Add a local git repository to get started
            </div>
          </div>
          <button
            className="rounded bg-accent px-3 py-1.5 text-[12px] font-medium text-accent-fg hover:opacity-90"
            onClick={() => void addRepository()}
          >
            Add repository
          </button>
        </div>
      ) : (
        <>
          {tab === "reviews" ? (
            <ReviewsView
              repoId={activeRepo.id}
              branches={branches}
              suggest={focusedBranch}
              reviews={reviews}
              refreshKey={refreshKey}
              onToast={show}
            />
          ) : tab === "worktrees" ? (
            <WorktreesView
              repos={settings.repos}
              activeRepoId={activeRepo.id}
              focusedPath={focusedWorktree}
              newFrom={focusedRef}
              refreshKey={refreshKey}
              openTargets={settings.openTargets}
              defaultOpenTarget={settings.defaultOpenTarget}
              onGo={goToWorktree}
              onToast={show}
              onChanged={refresh}
            />
          ) : tab === "compare" ? (
            <CompareView
              repoId={activeRepo.id}
              branches={branches}
              base={compareBase}
              head={compareHead}
              onChange={(base, head) => setComparePair({ base, head })}
              refreshKey={refreshKey}
              onToast={show}
            />
          ) : tab === "changes" ? (
            <ChangesView
              repoId={activeRepo.id}
              worktreePath={worktreeArg}
              branch={focusedBranch}
              status={workStatus}
              statusError={workStatusError}
              reload={reloadStatus}
              confirmActions={settings.confirmActions}
              onToast={show}
              onChanged={refresh}
            />
          ) : (
            <div className="flex min-h-0 flex-1">
              {showSidebar && (
                <>
                  <div style={{ width: sidebarWidth }} className="flex min-w-0 shrink-0">
                    <BranchPane
                      key={activeRepo.id}
                      repoId={activeRepo.id}
                      branches={branches}
                      worktrees={worktrees}
                      focusedWorktreePath={focusedWorktree}
                      worktreeArg={worktreeArg}
                      onFocusWorktree={setFocusedWorktree}
                      openTargets={settings.openTargets}
                      defaultOpenTarget={settings.defaultOpenTarget}
                      selectedRefs={selectedRefs}
                      onSelect={selectRef}
                      onCompare={openCompare}
                      showRemoteDefault={settings.showRemoteBranches}
                      refreshKey={refreshKey}
                      onToast={show}
                      onChanged={refresh}
                    />
                  </div>
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize branch panel"
                    onMouseDown={startSidebarResize}
                    className="-ml-[2px] w-[3px] shrink-0 cursor-col-resize hover:bg-accent/50 active:bg-accent/70"
                  />
                </>
              )}
              <div className="flex min-w-0 flex-1 flex-col">
                {dirtyCount > 0 && (
                  <button
                    className="flex shrink-0 items-center gap-2 border-b border-edge px-3 py-1.5 text-left hover:bg-hover"
                    onClick={() => setTab("changes")}
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full bg-warn" />
                    <span className="text-[12px] font-medium">Uncommitted changes</span>
                    <span className="text-[11px] text-faint">
                      {[
                        workStatus?.staged.length ? `${workStatus.staged.length} staged` : null,
                        workStatus?.unstaged.length
                          ? `${workStatus.unstaged.length} unstaged`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <span className="ml-auto text-[11px] text-faint">Open Changes →</span>
                  </button>
                )}
                <CommitGraph
                  repoId={activeRepo.id}
                  worktreePath={worktreeArg}
                  refs={selectedRefs}
                  pageSize={settings.commitsPerPage > 0 ? settings.commitsPerPage : 200}
                  refreshKey={refreshKey}
                  theme={theme}
                  search={commitSearch}
                  reviewBranch={focusedBranch}
                  onMarkReviewed={markFocusedReviewed}
                  onToast={show}
                  onChanged={refresh}
                />
              </div>
            </div>
          )}
        </>
      )}
      {activeRepo && (
        <Footer
          path={focusedWorktree || null}
          branchLabel={branchLabel}
          onBranchMenu={branchMenu.open}
          onWorktrees={() => {
            setView("main");
            setTab("worktrees");
          }}
          sync={sync}
          onSync={compareUpstream}
          onSettings={() => setView((v) => (v === "settings" ? "main" : "settings"))}
        />
      )}
      {branchMenu.menu}
      {openIn && activeRepo && (
        <ContextMenu
          x={openIn.x}
          y={openIn.y}
          onClose={() => setOpenIn(null)}
          items={settings.openTargets.map((t) => ({
            label: t.name,
            meta: t.id === settings.defaultOpenTarget ? "default" : undefined,
            onClick: () =>
              openWorktree(activeRepo.id, focusedWorktree, t.id).catch((e: unknown) =>
                show(String(e)),
              ),
          }))}
        />
      )}
      <Toast message={toast} />
    </main>
  );
}
