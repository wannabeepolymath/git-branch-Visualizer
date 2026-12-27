import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type UIEvent,
} from "react";
import {
  checkout,
  createBranch,
  diffCommitFile,
  getCommit,
  getLog,
  type CommitDetail,
  type CommitInfo,
} from "../lib/ipc";
import { cached, remember } from "../lib/cache";
import { laneColor, layoutGraph, passingLanes, type GraphLayout, type GraphRow } from "../lib/graph";
import { relTime } from "../lib/relTime";
import { ContextMenu, Dialog, PromptPopover, useEscape, type MenuItem } from "./ContextMenu";
import { DiffView, FileRow } from "./diff";
import { hueFor } from "./Header";
import { Icon } from "./Icon";
import { copyText } from "./Toast";

// Row height matches --row in index.css (28px); the virtual list needs it fixed.
const ROW_H = 28;
const LANE_W = 12;
const OVERSCAN = 8;
const MAX_RAIL_LANES = 8; // rail column stops growing past this; extra lanes clip

const NO_LAYOUT: GraphLayout = { rows: [], maxLanes: 0, lanes: [] };

/** Same commits, same decorations — all a refresh can change about a hash. */
function sameCommits(a: CommitInfo[], b: CommitInfo[]): boolean {
  return (
    a.length === b.length &&
    a.every((c, i) => c.hash === b[i].hash && c.refs.join("\n") === b[i].refs.join("\n"))
  );
}

const railX = (lane: number) => 9 + lane * LANE_W;

// One viewBox unit per pixel, lanes LANE_W apart, edges as cubic curves into and
// out of the node at mid-row (H = ROW_H, M = H/2).
const H = ROW_H;
const M = H / 2;

const Rail = memo(function Rail({ row, railW }: { row: GraphRow; railW: number }) {
  const L = railX(row.lane);
  // Allow a pixel for the stroke. Curves stay between their endpoint x values,
  // so keep any curve with either end in view, even when the node is clipped.
  const visibleLanes = Math.ceil((railW + 1 - railX(0)) / LANE_W);
  const paths: ReactNode[] = [];
  for (const j of passingLanes(row, visibleLanes))
    paths.push(<path key={`p${j}`} d={`M${railX(j)} 0V${H}`} style={{ stroke: laneColor(j) }} />);
  for (const j of row.ins) {
    if (row.lane >= visibleLanes && j >= visibleLanes) continue;
    const x = railX(j);
    paths.push(
      <path
        key={`i${j}`}
        d={`M${x} 0C${x} ${H / 3} ${L} ${H / 6} ${L} ${M}`}
        style={{ stroke: laneColor(j) }}
      />,
    );
  }
  for (const j of row.outs) {
    if (row.lane >= visibleLanes && j >= visibleLanes) continue;
    const x = railX(j);
    paths.push(
      <path
        key={`o${j}`}
        d={`M${L} ${M}C${L} ${(H * 5) / 6} ${x} ${(H * 2) / 3} ${x} ${H}`}
        style={{ stroke: laneColor(j) }}
      />,
    );
  }
  const c = laneColor(row.lane);
  return (
    <svg
      aria-hidden="true"
      className="rail"
      width={railW}
      height={ROW_H}
      viewBox={`0 0 ${railW} ${H}`}
      fill="none"
      strokeWidth={1.8}
    >
      {paths}
      <circle
        cx={L}
        cy={M}
        r={3.6}
        style={{ stroke: c, fill: row.outs.length > 1 ? "var(--bg)" : c }}
      />
    </svg>
  );
});

const refLabel = (r: string) => r.replace(/^tag:\s*/, "");

/** "origin/main" given remote names {origin}; tags and local branches aren't. */
function isRemoteRef(r: string, remotes: ReadonlySet<string>): boolean {
  const i = r.indexOf("/");
  return i > 0 && !r.startsWith("tag:") && remotes.has(r.slice(0, i));
}

/**
 * The ref a row's pill shows: the current branch, else a local one, else any.
 * A bare "HEAD" (the backend sends it only when detached) wins on a commit no
 * branch points at; otherwise it joins the "+N" list.
 */
function pickRef(
  refs: string[],
  remotes: ReadonlySet<string>,
  current: string | null,
): string | null {
  const real = refs.filter((r) => r !== "HEAD");
  if (refs.includes("HEAD") && real.every((r) => r.startsWith("tag:"))) return "HEAD";
  return (
    real.find((r) => r === current) ?? real.find((r) => !isRemoteRef(r, remotes)) ?? real[0] ?? null
  );
}

const ago = (unix: number) => {
  const t = relTime(unix);
  return t === "now" ? "just now" : `${t} ago`;
};

// Memoized: the list re-renders as it scrolls; this renders the file list.
const Inspector = memo(function Inspector({
  repoId,
  hash,
  detail,
  error,
  unpushed,
  onPush,
  onBack,
  onClose,
  onMenu,
  onToast,
}: {
  repoId: string;
  hash: string;
  detail: CommitDetail | null;
  /** Why the detail didn't load; null while loading or loaded. */
  error: string | null;
  /** "Not pushed to origin/x yet" when this commit is local-only, else null. */
  unpushed: string | null;
  onPush: () => void;
  onBack: () => void;
  onClose: () => void;
  onMenu: (e: MouseEvent<HTMLElement>) => void;
  onToast: (msg: string) => void;
}) {
  const [openDiff, setOpenDiff] = useState<{ path: string; text: string | null } | null>(null);
  // Identifies the diff on screen, so a slow load for another file can't land.
  const openKey = useRef<string | null>(null);
  openKey.current = openDiff ? `${hash}\n${openDiff.path}` : null;

  const showDiff = (path: string) => {
    setOpenDiff({ path, text: null }); // DiffView renders its loading state on null
    const key = `${hash}\n${path}`;
    diffCommitFile(repoId, hash, path)
      .then((text) => {
        if (openKey.current === key) setOpenDiff({ path, text });
      })
      .catch((e: unknown) => {
        onToast(String(e));
        if (openKey.current === key) setOpenDiff(null);
      });
  };

  return (
    <aside className="inspector" data-sub="commit">
      <div className="bar slim">
        <button className="ib sm only-medium" title="Return to history" onClick={onBack}>
          <Icon name="back" size={15} />
        </button>
        <button
          className="btn tight"
          title="Copy commit hash"
          onClick={() => copyText(hash, "Hash copied", onToast)}
        >
          <Icon name="commit" size={15} />
          <code>{hash.slice(0, 7)}</code>
          <Icon name="copy" size={13} />
        </button>
        <div className="grow" />
        <button className="ib sm" title="Commit actions" onClick={onMenu}>
          <Icon name="ellipsis" size={16} />
        </button>
        <button className="ib sm not-medium" title="Close details" onClick={onClose}>
          <Icon name="x" size={16} />
        </button>
      </div>
      {!detail ? (
        error ? (
          <div className="blank">
            <Icon name="warn" size={22} />
            <h2>Couldn’t load this commit</h2>
            <p className="select-text">{error}</p>
          </div>
        ) : (
          <div className="blank">Loading…</div>
        )
      ) : (
        <div className="scroll">
          <div className="detailTop select-text">
            <h2>{detail.subject}</h2>
            {detail.body.trim() !== "" && (
              <p className="whitespace-pre-wrap">{detail.body.trim()}</p>
            )}
            <div className="row byline" title={detail.authorEmail}>
              <span className="avatar" style={{ ["--t" as string]: hueFor(detail.authorName) }}>
                {detail.authorName
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((w) => w[0])
                  .join("")
                  .toUpperCase()}
              </span>
              <span>{detail.authorName}</span>
              <span className="meta" title={new Date(detail.timestamp * 1000).toLocaleString()}>
                {ago(detail.timestamp)}
              </span>
            </div>
            {unpushed && (
              <div className="localnote">
                <Icon name="push" size={14} />
                <span className="grow" title={unpushed}>
                  Not pushed yet
                </span>
                <button className="btn tight" onClick={onPush}>
                  Push
                </button>
              </div>
            )}
          </div>
          <div className="bar slim topline">
            <h3 className="grow">
              {detail.files.length} {detail.files.length === 1 ? "file" : "files"} changed
            </h3>
          </div>
          <div className="padlist">
            {detail.files.length === 0 ? (
              <p className="meta" style={{ padding: "0 10px" }}>
                No files changed
              </p>
            ) : (
              detail.files.map((f) => (
                <FileRow
                  key={f.path}
                  f={f}
                  selected={openDiff?.path === f.path}
                  onToggleDiff={() => showDiff(f.path)}
                />
              ))
            )}
          </div>
        </div>
      )}
      {openDiff && (
        <Dialog title={openDiff.path} big onClose={() => setOpenDiff(null)}>
          <DiffView text={openDiff.text} />
        </Dialog>
      )}
    </aside>
  );
});

export const CommitGraph = memo(function CommitGraph({
  repoId,
  worktreePath,
  refs,
  pageSize,
  refreshKey,
  search,
  searchNow,
  head,
  remotes,
  currentBranch,
  marks,
  outgoing,
  outgoingNote,
  onPush,
  reviewBranch,
  onMarkReviewed,
  onToast,
  onChanged,
}: {
  repoId: string;
  worktreePath?: string;
  refs: string[];
  pageSize: number;
  refreshKey: number;
  search: string; // raw text from the search box
  searchNow: boolean; // pasted or submitted with Enter
  /** Pane header (title bar, search row, uncommitted-changes card). */
  head: ReactNode;
  /** Remote names ("origin"), so a row's pill prefers a local ref. */
  remotes: ReadonlySet<string>;
  /** The focused worktree's branch: its pill gets a ring and dot. */
  currentBranch: string | null;
  /** Review checkpoints by commit hash → tooltip. */
  marks: ReadonlyMap<string, string>;
  /** The focused branch's commits its upstream (or any remote) lacks. */
  outgoing: ReadonlySet<string>;
  /** Tooltip for those: "Not pushed to origin/x yet" / "Not published yet". */
  outgoingNote: string;
  onPush: () => void;
  /** Branch a "Mark reviewed here" checkpoint applies to (the focused one); null hides it. */
  reviewBranch: string | null;
  onMarkReviewed: (hash: string) => void;
  onToast: (msg: string) => void;
  onChanged: () => void;
}) {
  // Only ordinary history goes in the session cache. Keep at most the last
  // search page in this view, and invalidate it on a refresh or target change.
  const logKey = `log:${repoId}\n${refs.join("\n")}\n${pageSize}`;
  const lastSearch = useRef<{ query: string; page: CommitInfo[] } | null>(null);
  useEffect(() => {
    lastSearch.current = null;
  }, [logKey, refreshKey]);
  const term = search.trim();
  const [query, setQuery] = useState(term);
  useEffect(() => {
    if (term === query) return;
    if (!term || searchNow || lastSearch.current?.query === term) {
      setQuery(term);
      return;
    }
    const t = setTimeout(() => setQuery(term), 250);
    return () => clearTimeout(t);
  }, [term, query, searchNow]);
  const searching = query !== "";
  const initial = searching ? undefined : cached<CommitInfo[]>(logKey);
  const [commits, setCommits] = useState<CommitInfo[]>(() => initial ?? []);
  const [loading, setLoading] = useState(!initial);
  const [done, setDone] = useState(!!initial && initial.length < pageSize);
  // First row under the viewport's top edge, not raw scrollTop: the list renders
  // when this changes (every row), not on every scroll event.
  const [scrollRow, setScrollRow] = useState(0);
  const [viewH, setViewH] = useState(400);
  // Inspected commit, null until the user clicks one. Wide layouts show it beside
  // the graph; the popover swaps the graph for it (`narrowOpen`).
  const [picked, setPicked] = useState<string | null>(null);
  const [narrowOpen, setNarrowOpen] = useState(false);
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [detailErr, setDetailErr] = useState<{ hash: string; msg: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; commit: CommitInfo } | null>(null);
  const [refsMenu, setRefsMenu] = useState<{ x: number; y: number; refs: string[] } | null>(null);
  const [prompt, setPrompt] = useState<{ x: number; y: number; hash: string } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const loadingMoreRef = useRef(false);
  // Bumped on every repo/refs switch; in-flight loadMore pages from a previous
  // query check it before appending (else they'd land in the new list).
  const queryGenRef = useRef(0);
  const lenRef = useRef(0);
  lenRef.current = commits.length;
  const commitsRef = useRef(commits);
  commitsRef.current = commits;
  // How deep the user is, for sizing a refresh (rows down to the viewport's bottom).
  const depthRef = useRef(0);

  // Array identity changes each render; a joined key drives the reload effect. \n can't appear in a ref name.
  const refsKey = refs.join("\n");

  // Reset before painting a new target. In particular, never draw a graph
  // through search results (which have gaps) when clearing the query.
  const [target, setTarget] = useState({ logKey, query });
  const resetting = target.logKey !== logKey || target.query !== query;
  if (resetting) {
    setTarget({ logKey, query });
    const hit = target.logKey === logKey && lastSearch.current?.query === query
      ? lastSearch.current.page
      : initial;
    setCommits(hit ?? []);
    setDone(!!hit && hit.length < pageSize);
    setLoading(!hit || searching);
    setPicked(null);
    setMenu(null);
    setRefsMenu(null);
    setPrompt(null);
    setNarrowOpen(false);
    setScrollRow(0);
  }

  const seenRefreshKey = useRef(refreshKey);
  useEffect(() => {
    let live = true;
    // A target change and a refresh in one render need just this first page.
    seenRefreshKey.current = refreshKey;
    // A refresh that lands first bumps the generation: this older page must not
    // overwrite it. Deps don't change on a refresh, so `live` alone can't tell.
    const gen = ++queryGenRef.current;
    containerRef.current?.scrollTo(0, 0);
    getLog(repoId, refs, 0, pageSize, query, initial)
      .then((cs) => {
        if (!live || gen !== queryGenRef.current) return;
        if (query) lastSearch.current = { query, page: cs };
        else remember(logKey, cs);
        setDone(cs.length < pageSize);
        // Same as the cached page (the usual case): no re-layout or re-render.
        if (!sameCommits(commitsRef.current, cs)) setCommits(cs);
      })
      .catch((e: unknown) => {
        // a superseded search is killed: not news
        if (!live || gen !== queryGenRef.current) return;
        if (query) {
          lastSearch.current = null;
          setCommits([]);
        }
        onToast(String(e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [repoId, refsKey, pageSize, query]); // eslint-disable-line react-hooks/exhaustive-deps

  // External refresh (repo-changed, branch ops): reload in place, but only as deep
  // as the user is (rounded up to whole pages) — not every page loaded so far,
  // which on a deep scroll meant 5,000 commits and 1 MB per refresh. Rows below
  // are dropped and lazy-load again.
  useEffect(() => {
    // Mount (incl. returning from Settings): the load effect above already fetches.
    if (refreshKey === seenRefreshKey.current) return;
    seenRefreshKey.current = refreshKey;
    const limit = Math.max(pageSize, Math.ceil(depthRef.current / pageSize) * pageSize);
    let live = true;
    // Deps are [refreshKey] alone, so `live` never trips on a repo/refs switch —
    // only the generation catches a page fetched for the previous target.
    const gen = queryGenRef.current;
    getLog(repoId, refs, 0, limit, query, commitsRef.current)
      .then((cs) => {
        if (!live || gen !== queryGenRef.current) return;
        setDone(cs.length < limit);
        if (!query) remember(logKey, cs.slice(0, pageSize));
        // Unchanged (the usual case): keep the array, so no re-layout or re-render.
        if (sameCommits(commitsRef.current, cs)) return;
        // The list may now be shorter: a page in flight was asked for at the old
        // length and would land past a gap. New generation → it's dropped.
        queryGenRef.current += 1;
        setCommits(cs);
      })
      .catch((e: unknown) => {
        if (live && gen === queryGenRef.current) onToast(String(e));
      });
    return () => {
      live = false;
    };
  }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewH(el.clientHeight));
    ro.observe(el);
    setViewH(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  // The user's pick; one a refresh dropped closes the inspector.
  const shown = useMemo(
    () => (picked && commits.some((c) => c.hash === picked) ? picked : null),
    [picked, commits],
  );
  useEffect(() => {
    if (!shown) return setDetail(null);
    let live = true;
    getCommit(repoId, shown)
      .then((d) => {
        if (!live) return;
        setDetail(d);
        setDetailErr(null);
      })
      .catch((e: unknown) => {
        if (live) setDetailErr({ hash: shown, msg: String(e) });
      });
    return () => {
      live = false;
    };
  }, [repoId, shown, refreshKey]);

  // The inspector replaces the graph only while it shows something; once it
  // closes (or a refresh drops its commit) the popover is back on the graph.
  if (narrowOpen && !shown) setNarrowOpen(false);
  const detailOpen = narrowOpen && shown !== null;
  // ≤780 the inspector replaces the graph (workspace.css); wider, it sits beside it.
  const sideBySide = () => (containerRef.current?.closest(".window")?.clientWidth ?? 0) > 780;
  const closeInspector = () => {
    setPicked(null);
    setNarrowOpen(false);
  };

  // Escape returns the popover from a commit to the graph (dialogs above it first).
  useEscape(() => {
    if (sideBySide()) return false;
    setNarrowOpen(false);
  }, detailOpen);

  // Searching hides the rail, and a filtered list's missing parents made this
  // quadratic: 415 ms per page at 2,000 results (measured). Otherwise a loaded page
  // continues the previous layout instead of redoing it (loadMore appends).
  const layoutRef = useRef<{ commits: CommitInfo[]; layout: GraphLayout } | null>(null);
  const { rows, maxLanes } = useMemo(() => {
    if (searching || resetting) {
      layoutRef.current = null;
      return NO_LAYOUT;
    }
    const p = layoutRef.current;
    const n = p?.commits.length ?? 0;
    const appended = p && n > 0 && n <= commits.length && p.commits[n - 1] === commits[n - 1];
    const layout = appended ? layoutGraph(commits, p.layout) : layoutGraph(commits);
    layoutRef.current = { commits, layout };
    return layout;
  }, [commits, searching, resetting]);
  const fullRailW = maxLanes * LANE_W + 5;
  // User-dragged rail width; null = auto (capped at MAX_RAIL_LANES). Never wider than the graph needs.
  const [railOverride, setRailOverride] = useState<number | null>(() => {
    const n = Number(localStorage.getItem("bv.railWidth"));
    return n > 0 ? n : null;
  });
  const railW = Math.min(
    railOverride ?? Math.min(maxLanes, MAX_RAIL_LANES) * LANE_W + 5,
    fullRailW,
  );
  const startRailResize = (e: MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = railW;
    let last = startW;
    const move = (ev: globalThis.MouseEvent) => {
      last = Math.min(Math.max(startW + ev.clientX - startX, LANE_W + 5), fullRailW);
      setRailOverride(last);
    };
    // Saved only after a real drag: the clicks of a double-click (reset) mustn't re-save.
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      if (last !== startW) localStorage.setItem("bv.railWidth", String(last));
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  const resetRail = () => {
    setRailOverride(null);
    localStorage.removeItem("bv.railWidth");
  };
  // Where the rail starts inside the list (row margin + padding, which the CSS
  // varies by width), so the resize grip sits on the rail's right edge.
  const listRef = useRef<HTMLDivElement>(null);
  const [railLeft, setRailLeft] = useState(12);
  useLayoutEffect(() => {
    const rail = listRef.current?.querySelector(".commitrow .rail");
    if (rail)
      setRailLeft(
        rail.getBoundingClientRect().left - listRef.current!.getBoundingClientRect().left,
      );
  });

  const loadMore = () => {
    if (loadingMoreRef.current || done || loading) return;
    loadingMoreRef.current = true;
    const gen = queryGenRef.current;
    getLog(repoId, refs, lenRef.current, pageSize, query)
      .then((next) => {
        if (gen !== queryGenRef.current) return; // repo/refs switched mid-flight
        if (next.length < pageSize) setDone(true);
        // Dedupe by hash: skip-based paging can overlap when commits land
        // between pages (duplicate keys would break React + the graph layout).
        setCommits((cur) => {
          const seen = new Set(cur.map((c) => c.hash));
          return [...cur, ...next.filter((c) => !seen.has(c.hash))];
        });
      })
      .catch((e: unknown) => {
        if (gen === queryGenRef.current) onToast(String(e));
      })
      .finally(() => {
        loadingMoreRef.current = false;
      });
  };

  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    setScrollRow(Math.floor(el.scrollTop / ROW_H));
    if (el.scrollTop + el.clientHeight > el.scrollHeight - ROW_H * 12) loadMore();
  };

  // Clicking the open commit again closes the side panel (wide); any click opens
  // it full-size in the popover.
  const pick = (c: CommitInfo) => {
    if (sideBySide() && c.hash === shown) return closeInspector();
    setPicked(c.hash);
    setNarrowOpen(true);
  };

  const openMenu = (e: MouseEvent, c: CommitInfo) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, commit: c });
  };

  const copy = (text: string, ok: string) => copyText(text, ok, onToast);

  const menuItems = (m: { x: number; y: number; commit: CommitInfo }): MenuItem[] => [
    { label: "Copy hash", onClick: () => copy(m.commit.hash, "Hash copied") },
    { label: "Copy message", onClick: () => copy(m.commit.subject, "Message copied") },
    {
      label: "Create branch here…",
      divider: true,
      onClick: () => setPrompt({ x: m.x, y: m.y, hash: m.commit.hash }),
    },
    ...(reviewBranch
      ? [
          {
            label: `Mark ${reviewBranch} reviewed here`,
            onClick: () => onMarkReviewed(m.commit.hash),
          },
        ]
      : []),
    {
      label: "Checkout (detached)",
      onClick: () =>
        checkout(repoId, m.commit.hash, worktreePath)
          .then(() => {
            onToast(`Checked out ${m.commit.hash.slice(0, 7)}`);
            onChanged();
          })
          .catch((e: unknown) => onToast(String(e))),
    },
  ];

  // ---- virtualization math
  const scrollTop = scrollRow * ROW_H; // ≤ 1 row above the real top; OVERSCAN covers it
  depthRef.current = Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN;
  const totalH = commits.length * ROW_H + (done ? 0 : ROW_H);
  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const last = Math.min(commits.length - 1, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN);

  const visible: ReactNode[] = [];
  for (let i = first; i <= last; i++) {
    const c = commits[i];
    const row = rows[i]; // undefined while searching (no layout)
    if (!c) break;
    const ref = pickRef(c.refs, remotes, currentBranch);
    const others = c.refs.filter((r) => r !== ref);
    const name = ref && refLabel(ref);
    const isTag = ref?.startsWith("tag:") ?? false;
    const detached = ref === "HEAD";
    const current = ref !== null && ref === currentBranch;
    // With the rail, a pill takes its lane's colour; without, tag/current/other tones.
    const tone = row ? "" : isTag || detached ? "orange" : current ? "green" : "sky";
    const mark = marks.get(c.hash);
    const unpushed = outgoing.has(c.hash);
    visible.push(
      <div
        key={c.hash}
        className={`commitrow ${c.hash === shown ? "selected" : ""}`}
        style={{ position: "absolute", left: 0, right: 0, top: i * ROW_H }}
        onContextMenu={(e) => openMenu(e, c)}
      >
        <button className="grow" title={c.subject} onClick={() => pick(c)}>
          {row ? <Rail row={row} railW={railW} /> : <Icon name="commit" size={15} />}
          <span className="name">{c.subject}</span>
          {unpushed && (
            <span className="ckpt green" role="img" aria-label={outgoingNote} title={outgoingNote}>
              <Icon name="push" size={12} />
            </span>
          )}
          {mark && (
            <span className="ckpt sky" title={mark}>
              <Icon name="pinmark" size={12} />
            </span>
          )}
        </button>
        {ref && (
          <button
            className={`chip ${tone} ${current ? "current" : ""}`}
            style={row ? { color: laneColor(row.lane) } : undefined}
            title={
              detached
                ? `Detached HEAD — checked out here, not on a branch\nClick to copy the hash`
                : `${current ? "Current branch · " : ""}${c.refs.map(refLabel).join(", ")}\nClick to copy`
            }
            onClick={() => (detached ? copy(c.hash, "Hash copied") : copy(name!, "Name copied"))}
          >
            {current && <i className="pip green" />}
            <Icon name={isTag ? "tag" : detached ? "commit" : "branch"} size={11} />
            <span className="name">{name}</span>
          </button>
        )}
        {others.length > 0 && (
          <button
            className="chip muted"
            title={`Also here: ${others.map(refLabel).join(", ")}`}
            onClick={(e) => {
              const b = e.currentTarget.getBoundingClientRect();
              setRefsMenu({ x: b.left, y: b.bottom + 4, refs: [ref!, ...others] });
            }}
          >
            +{others.length}
          </button>
        )}
        <button
          className="hash mono"
          title={`Copy ${c.hash}`}
          onClick={() => copy(c.hash, "Hash copied")}
        >
          {c.hash.slice(0, 7)}
        </button>
        <span className="when">{relTime(c.timestamp)}</span>
      </div>,
    );
  }

  return (
    <div className={`view ${detailOpen ? "detail-open" : ""}`}>
      <div className="stack grow graphPane">
        {head}
        {/* Container stays mounted across empty/loading states so the ResizeObserver keeps tracking. */}
        <div ref={containerRef} className="scroll graphscroll" onScroll={onScroll}>
          {commits.length === 0 ? (
            <div className="blank h-full">
              <Icon name={searching ? "search" : "commit"} size={26} />
              <h2>
                {loading ? "Loading commits…" : searching ? "No matching commits" : "No commits"}
              </h2>
              {!loading && searching && <p>Try a message or a hash.</p>}
            </div>
          ) : (
            <div ref={listRef} className="relative" style={{ height: totalH }}>
              {visible}
              {!searching && (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize commit graph"
                  title="Drag to resize graph · double-click to reset"
                  className="railgrip"
                  style={{ left: railLeft + railW - 2 }}
                  onMouseDown={startRailResize}
                  onDoubleClick={resetRail}
                />
              )}
              {!done && (
                <div
                  className="blank"
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: totalH - ROW_H,
                    padding: 8,
                  }}
                >
                  Loading more…
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {shown && (
        <Inspector
          repoId={repoId}
          hash={shown}
          detail={detail?.hash === shown ? detail : null}
          error={detailErr?.hash === shown ? detailErr.msg : null}
          unpushed={outgoing.has(shown) ? outgoingNote : null}
          onPush={onPush}
          // Back returns to the graph: in the popover by leaving the commit picked
          // (its row stays highlighted); beside the graph by closing the panel.
          onBack={() => (sideBySide() ? closeInspector() : setNarrowOpen(false))}
          onClose={closeInspector}
          onMenu={(e) => {
            const c = commits.find((x) => x.hash === shown);
            const r = e.currentTarget.getBoundingClientRect();
            if (c) setMenu({ x: r.right - 232, y: r.bottom + 4, commit: c });
          }}
          onToast={onToast}
        />
      )}

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu)} onClose={() => setMenu(null)} />
      )}
      {refsMenu && (
        <ContextMenu
          x={refsMenu.x}
          y={refsMenu.y}
          items={refsMenu.refs.map((r) => ({
            label: refLabel(r),
            meta:
              r === "HEAD"
                ? "detached"
                : r === currentBranch
                  ? "current"
                  : r.startsWith("tag:")
                    ? "tag"
                    : isRemoteRef(r, remotes)
                      ? "remote"
                      : "branch",
            onClick: () => copy(refLabel(r), "Name copied"),
          }))}
          onClose={() => setRefsMenu(null)}
        />
      )}
      {prompt && (
        <PromptPopover
          x={prompt.x}
          y={prompt.y}
          title={`New branch at ${prompt.hash.slice(0, 7)}`}
          withInput
          placeholder="branch name"
          confirmLabel="Create"
          onConfirm={async (v) => {
            await createBranch(repoId, v, prompt.hash);
            onToast(`Created ${v}`);
            onChanged();
          }}
          onClose={() => setPrompt(null)}
        />
      )}
    </div>
  );
});
