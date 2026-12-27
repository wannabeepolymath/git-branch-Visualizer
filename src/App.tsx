import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addRepo,
  getBranches,
  getPlatformInfo,
  getWorktreeMetadata,
  getSettings,
  openWorktree,
  normalizeTheme,
  onRepoChanged,
  onTrayMenu,
  onWindowShown,
  outgoingCommits,
  pickRepoFolder,
  recenterWindow,
  setActiveRepo,
  type BranchInfo,
  type PlatformInfo,
  type Settings,
  type WorktreeMetadata,
} from "./lib/ipc";
import { cached, remember } from "./lib/cache";
import { BranchPane } from "./components/BranchPane";
import { ChangesView, changeCount, useWorkingStatus } from "./components/ChangesView";
import { CommitGraph } from "./components/CommitGraph";
import { CompareView, defaultBase } from "./components/CompareView";
import { Footer, Header, IconButton, useBranchMenu, useSync } from "./components/Header";
import { ContextMenu, Dialog } from "./components/ContextMenu";
import { Icon, type IconName } from "./components/Icon";
import { ReviewsView, useReviews } from "./components/ReviewsView";
import { WorktreesView } from "./components/WorktreesView";
import { SettingsView } from "./components/SettingsView";
import { Toast, useToast } from "./components/Toast";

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
  const [worktrees, setWorktrees] = useState<WorktreeMetadata[]>([]);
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
  const [commitSearch, setCommitSearch] = useState("");
  const [searchNow, setSearchNow] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [showSidebar, setShowSidebar] = useState(() => localStorage.getItem("bv.sidebar") !== "0");
  const [branchesDialog, setBranchesDialog] = useState(false);
  const toggleSidebar = useCallback(
    () =>
      setShowSidebar((v) => {
        localStorage.setItem("bv.sidebar", v ? "0" : "1");
        return !v;
      }),
    [],
  );
  // Wide windows show the branch list beside the graph; narrow ones (no room for
  // it, see workspace.css ≤960) open it as a dialog instead.
  const branchesButton = () => {
    if ((document.querySelector(".window")?.clientWidth ?? 0) > 960) toggleSidebar();
    else setBranchesDialog(true);
  };
  const { toast, show } = useToast();
  const resetWindow = useCallback(() => {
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
    // Never the old project's lists (their menus would act on the new repo id):
    // this project's lists from its last visit, if any, while fresh ones load.
    setBranches(cached<BranchInfo[]>(`branches:${repoId}`) ?? []);
    setWorktrees(cached<WorktreeMetadata[]>(`worktrees:${repoId}`) ?? []);
    // A worktree picked in the Worktrees tab is the target from the first render
    // (the listing still validates it); otherwise "" re-defaults on next fetch.
    const want = pendingFocus.current;
    setFocusedWorktree(want && want.repoId === repoId ? want.path : "");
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
  const dirtyCount = useMemo(() => changeCount(workStatus), [workStatus]);
  const focusedTree = worktrees.find((w) => w.path === focusedWorktree);
  const focusedBranch = focusedTree?.branch ?? null;
  const focusedBranchInfo = branches.find((b) => !b.isRemote && b.name === focusedBranch) ?? null;
  const branchLabel = focusedBranch ?? (focusedTree ? focusedTree.head.slice(0, 7) : null);
  const sync = useSync(repoId, worktreeArg, focusedBranchInfo, refresh, show);
  const branchMenu = useBranchMenu(repoId, branches, focusedBranch, worktreeArg, refresh, show);
  const [openIn, setOpenIn] = useState<{ x: number; y: number; el: HTMLElement } | null>(null);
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
  // Remote names ("origin"), from remote branches and upstreams — remote branches
  // aren't listed when "Show remote branches" is off, but the log still has them.
  const remotes = useMemo(
    () =>
      new Set([
        "origin",
        ...branches.flatMap((b) => {
          const r = b.isRemote ? b.name : b.upstream;
          return r?.includes("/") ? [r.slice(0, r.indexOf("/"))] : [];
        }),
      ]),
    [branches],
  );

  // The focused branch's commits that aren't on its upstream (or, unpublished,
  // on any remote) — History marks them. None to ask about when in sync.
  const outBranch = focusedBranchInfo;
  const outKey =
    repoId && outBranch && (!outBranch.upstream || outBranch.ahead > 0)
      ? `${repoId}\n${outBranch.name}\n${outBranch.upstream ?? ""}`
      : null;
  const [outgoing, setOutgoing] = useState<{ key: string; hashes: string[] } | null>(null);
  useEffect(() => {
    if (!outKey || !repoId || !outBranch) return;
    let live = true;
    outgoingCommits(repoId, outBranch.name, outBranch.upstream).then(
      (hashes) => {
        if (live)
          setOutgoing((cur) =>
            cur?.key === outKey && sameJson(cur.hashes, hashes) ? cur : { key: outKey, hashes },
          );
      },
      () => {}, // ponytail: the marker is a hint; a failure just shows none (no toast per refresh)
    );
    return () => {
      live = false;
    };
  }, [outKey, outBranch?.ahead, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const outHashes = outgoing?.key === outKey ? outgoing.hashes : null;
  const outgoingSet = useMemo(() => new Set(outHashes), [outHashes]);
  const outgoingNote = outBranch?.upstream
    ? `Not pushed to ${outBranch.upstream} yet`
    : "Not published yet";
  const marks = useMemo(
    () =>
      new Map(
        Object.entries(reviews.checkpoints).map(([b, cp]) => [cp.hash, `Reviewed ${b} up to here`]),
      ),
    [reviews.checkpoints],
  );
  // A detached focused worktree: its own commit. "HEAD" would resolve in the
  // repo's main worktree, which is not what the user is looking at.
  const focusedRef = focusedBranch ?? focusedTree?.head ?? "HEAD";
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
  const selectInDialog = useCallback(
    (ref: string | null, additive: boolean) => {
      selectRef(ref, additive);
      if (!additive) setBranchesDialog(false);
    },
    [selectRef],
  );
  const compareInDialog = useCallback(
    (base: string, head: string) => {
      setBranchesDialog(false);
      openCompare(base, head);
    },
    [openCompare],
  );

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
  const theme = normalizeTheme(settings?.theme ?? "ink");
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
        remember(`branches:${repoId}`, b);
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
    getWorktreeMetadata(repoId)
      .then((ws) => {
        if (!live) return;
        remember(`worktrees:${repoId}`, ws);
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

  const closeSearch = () => {
    setCommitSearch("");
    setSearchOpen(false);
  };
  const reviewed = focusedBranch ? reviews.checkpoints[focusedBranch] : undefined;
  const historyTools = (
    <>
      {focusedBranch && reviewed && (
        <button
          className={`btn tight ckbtn wide ${reviews.states[focusedBranch]?.new ? "sky" : ""}`}
          title={`Commits on ${focusedBranch} since you last reviewed it`}
          onClick={() => setTab("reviews")}
        >
          <Icon name="pinmark" size={14} />
          {reviews.states[focusedBranch]?.new ?? 0} since review
        </button>
      )}
      {searchOpen || commitSearch ? (
        <label className="ctrl topsearch">
          <Icon name="search" size={14} />
          <input
            autoFocus
            value={commitSearch}
            placeholder="Message or hash"
            aria-label="Search commits"
            onChange={(e) => {
              setCommitSearch(e.target.value);
              setSearchNow((e.nativeEvent as InputEvent).inputType === "insertFromPaste");
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") closeSearch();
              if (e.key === "Enter" && !e.nativeEvent.isComposing) setSearchNow(true);
            }}
            // Collapse back to the icon only when there's nothing to keep showing.
            onBlur={() => commitSearch === "" && setSearchOpen(false)}
          />
          {commitSearch && (
            <button
              className="ib sm"
              aria-label="Clear search"
              onMouseDown={(e) => e.preventDefault()} // keep focus in the input
              onClick={closeSearch}
            >
              <Icon name="x" size={13} />
            </button>
          )}
        </label>
      ) : (
        <IconButton icon="search" label="Search commits" onClick={() => setSearchOpen(true)} />
      )}
      <IconButton
        icon="side"
        label={showSidebar ? "Hide branches" : "Show branches"}
        className={showSidebar ? "on" : ""}
        onClick={branchesButton}
      />
    </>
  );

  return (
    <main className="window shell">
      <Header
        settings={settings}
        activeRepo={activeRepo}
        inSettings={view === "settings"}
        onSwitchRepo={(id) => void switchRepo(id)}
        onAddRepo={() => void addRepository()}
        onToggleSettings={() => setView((v) => (v === "settings" ? "main" : "settings"))}
        onToast={show}
        onResetWindow={resetWindow}
        refreshKey={refreshKey}
        onSettingsChange={setSettings}
        branchLabel={branchLabel}
        onBranchMenu={branchMenu.open}
        sync={sync}
        onCompareUpstream={compareUpstream}
        tools={view === "main" && activeRepo && tab === "history" ? historyTools : undefined}
      />
      {activeRepo && view === "main" && (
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
                const el = e.currentTarget;
                const r = el.getBoundingClientRect();
                setOpenIn((o) => (o ? null : { x: r.right - 232, y: r.bottom + 4, el }));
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
        <div className="blank grow">
          <Icon name="branch" size={26} />
          <h2>Add your first repository</h2>
          <p>Select a local Git working folder to explore its branches and commits.</p>
          <button className="btn primary" onClick={() => void addRepository()}>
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
              base={comparePair?.base ?? defaultBase(branches)}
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
              onViewHistory={() => setTab("history")}
              onToast={show}
              onChanged={refresh}
            />
          ) : (
            <div className="view">
              {showSidebar && (
                <BranchPane
                  key={activeRepo.id}
                  repoId={activeRepo.id}
                  branches={branches}
                  worktrees={worktrees}
                  focusedWorktreePath={focusedWorktree}
                  worktreeArg={worktreeArg}
                  onFocusWorktree={setFocusedWorktree}
                  selectedRefs={selectedRefs}
                  onSelect={selectRef}
                  onCompare={openCompare}
                  showRemoteDefault={settings.showRemoteBranches}
                  newFrom={focusedRef}
                  refreshKey={refreshKey}
                  onToast={show}
                  onChanged={refresh}
                />
              )}
              <CommitGraph
                repoId={activeRepo.id}
                worktreePath={worktreeArg}
                refs={selectedRefs}
                pageSize={settings.commitsPerPage > 0 ? settings.commitsPerPage : 200}
                refreshKey={refreshKey}
                search={commitSearch}
                searchNow={searchNow}
                remotes={remotes}
                currentBranch={focusedBranch}
                marks={marks}
                outgoing={outgoingSet}
                outgoingNote={outgoingNote}
                onPush={sync.doPush}
                reviewBranch={focusedBranch}
                onMarkReviewed={markFocusedReviewed}
                onToast={show}
                onChanged={refresh}
                head={
                  <>
                    {dirtyCount > 0 && (
                      <button className="working" onClick={() => setTab("changes")}>
                        <i className="pip orange" />
                        <span className="ellipsis grow">Uncommitted changes</span>
                        <span className="meta">
                          {dirtyCount} {dirtyCount === 1 ? "file" : "files"}
                        </span>
                        <Icon name="right" size={13} />
                      </button>
                    )}
                  </>
                }
              />
            </div>
          )}
        </>
      )}
      {activeRepo && view === "main" && (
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
          onSettings={() => setView("settings")}
        />
      )}
      {branchMenu.menu}
      {branchesDialog && activeRepo && (
        <Dialog title="Branches" onClose={() => setBranchesDialog(false)}>
          <BranchPane
            repoId={activeRepo.id}
            branches={branches}
            worktrees={worktrees}
            focusedWorktreePath={focusedWorktree}
            worktreeArg={worktreeArg}
            onFocusWorktree={setFocusedWorktree}
            selectedRefs={selectedRefs}
            onSelect={selectInDialog}
            onCompare={compareInDialog}
            showRemoteDefault={settings.showRemoteBranches}
            newFrom={focusedRef}
            inDialog
            refreshKey={refreshKey}
            onToast={show}
            onChanged={refresh}
          />
        </Dialog>
      )}
      {openIn && activeRepo && (
        <ContextMenu
          x={openIn.x}
          y={openIn.y}
          anchor={openIn.el}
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
