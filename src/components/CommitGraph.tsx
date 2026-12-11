import {
  memo,
  useCallback,
  useEffect,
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
  DIFF_TRUNCATED,
  diffCommitFile,
  diffFile,
  discardFiles,
  getCommit,
  getLog,
  getStatus,
  stageFiles,
  unstageFiles,
  type CommitDetail,
  type CommitInfo,
  type FileChange,
  type ThemeName,
  type WorkingStatus,
} from "../lib/ipc";
import { laneColor, layoutGraph, type GraphLayout, type GraphRow } from "../lib/graph";
import { relTime } from "../lib/relTime";
import { CommitBox } from "./CommitBox";
import { ContextMenu, PromptPopover, type MenuItem } from "./ContextMenu";

const ROW_H = 28;
const LANE_W = 12;
const DETAIL_H = 236;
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

function railX(lane: number): number {
  return 6 + lane * LANE_W;
}

function Rail({ row, railW, theme }: { row: GraphRow; railW: number; theme: ThemeName }) {
  const cx = railX(row.lane);
  const cy = ROW_H / 2;
  const paths: ReactNode[] = [];
  for (const j of row.passes) {
    paths.push(<path key={`p${j}`} d={`M ${railX(j)} 0 V ${ROW_H}`} stroke={laneColor(j, theme)} />);
  }
  for (const j of row.ins) {
    const d =
      j === row.lane
        ? `M ${cx} 0 V ${cy}`
        : `M ${railX(j)} 0 Q ${railX(j)} ${cy} ${cx} ${cy}`;
    paths.push(<path key={`i${j}`} d={d} stroke={laneColor(j, theme)} />);
  }
  for (const j of row.outs) {
    const d =
      j === row.lane
        ? `M ${cx} ${cy} V ${ROW_H}`
        : `M ${cx} ${cy} Q ${railX(j)} ${cy} ${railX(j)} ${ROW_H}`;
    paths.push(<path key={`o${j}`} d={d} stroke={laneColor(j, theme)} />);
  }
  const isMerge = row.outs.length > 1;
  const c = laneColor(row.lane, theme);
  // Terminal reads as a TUI: square nodes with a faint neon glow.
  const glow = theme === "terminal" ? { filter: `drop-shadow(0 0 1.8px ${c})` } : undefined;
  const node =
    theme === "terminal" ? (
      isMerge ? (
        <rect x={cx - 3} y={cy - 3} width={6} height={6} strokeWidth={1.6} stroke={c} className="fill-surface" style={glow} />
      ) : (
        <rect x={cx - 3} y={cy - 3} width={6} height={6} fill={c} style={glow} />
      )
    ) : isMerge ? (
      <circle cx={cx} cy={cy} r={3} strokeWidth={1.5} stroke={c} className="fill-surface" />
    ) : (
      <circle cx={cx} cy={cy} r={3} fill={c} />
    );
  return (
    <svg width={railW} height={ROW_H} className="shrink-0 overflow-hidden">
      <g fill="none" strokeWidth={1.5}>
        {paths}
      </g>
      {node}
    </svg>
  );
}

// `full` drops the inline width cap so the whole ref name shows — used in the
// overflow popover where there's no neighboring content to crowd.
function RefPill({
  r,
  theme,
  full,
  onCopy,
}: {
  r: string;
  theme: ThemeName;
  full?: boolean;
  onCopy: (name: string) => void;
}) {
  const isTag = r.startsWith("tag:");
  const label = isTag ? r.slice(4) : r;
  const copyProps = {
    title: `Copy ${label}`,
    onClick: (e: MouseEvent) => {
      e.stopPropagation(); // don't toggle the row
      onCopy(label);
    },
  };
  // Terminal drops the pill chrome for bracketed tags — [branch] / <tag>.
  if (theme === "terminal") {
    return (
      <button
        {...copyProps}
        className={`cursor-pointer text-left font-mono text-[9.5px] hover:underline leading-[14px] font-semibold ${
          full ? "whitespace-nowrap" : "max-w-[110px] shrink-0 truncate"
        } ${isTag ? "text-tag-fg" : "text-pill-fg"}`}
      >
        {isTag ? `<${label}>` : `[${label}]`}
      </button>
    );
  }
  return (
    <button
      {...copyProps}
      className={`cursor-pointer rounded-sm px-1 text-left text-[9px] hover:brightness-110 leading-[14px] font-medium ${
        full ? "whitespace-nowrap" : "max-w-[76px] shrink-0 truncate"
      } ${isTag ? "bg-tag text-tag-fg" : "bg-pill text-pill-fg"}`}
    >
      {label}
    </button>
  );
}

function statusColor(status: string): string {
  switch (status.charAt(0)) {
    case "A":
      return "text-add";
    case "D":
      return "text-del";
    case "M":
      return "text-mod";
    case "R":
    case "C":
      return "text-ren";
    case "?":
      return "text-add"; // untracked (new file)
    case "U":
      return "text-warn"; // merge conflict
    default:
      return "text-muted";
  }
}

function FileRow({
  f,
  actions,
  actionsVisible,
  onToggleDiff,
}: {
  f: FileChange;
  actions?: ReactNode;
  actionsVisible?: boolean; // keep actions shown even without hover (confirm armed)
  onToggleDiff?: () => void;
}) {
  return (
    <div
      className={`group flex items-center gap-1.5 py-px text-[11px] ${
        onToggleDiff ? "cursor-pointer" : ""
      }`}
      onClick={onToggleDiff}
    >
      <span className={`w-3 shrink-0 text-center font-mono font-semibold ${statusColor(f.status)}`}>
        {f.status.charAt(0)}
      </span>
      <span className="min-w-0 flex-1 truncate text-muted" title={f.path}>
        {f.path}
      </span>
      {actions && (
        <span
          className={`flex shrink-0 items-center gap-1 ${
            actionsVisible ? "" : "opacity-0 group-hover:opacity-100"
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          {actions}
        </span>
      )}
    </div>
  );
}

function ActBtn({
  label,
  title,
  onClick,
  danger,
}: {
  label: string;
  title: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      title={title}
      onClick={onClick}
      className={`rounded px-1 text-[10px] leading-[15px] ${
        danger ? "text-del hover:bg-del/10" : "text-muted hover:bg-hover"
      }`}
    >
      {label}
    </button>
  );
}

function diffLineClass(ln: string): string {
  if (ln === DIFF_TRUNCATED) return "text-faint";
  if (ln.startsWith("@@")) return "text-accent";
  if (ln.startsWith("+++") || ln.startsWith("---")) return "text-faint";
  if (/^(diff |index |new file|deleted file|rename |similarity |Binary )/.test(ln))
    return "text-faint";
  if (ln.startsWith("+")) return "text-add";
  if (ln.startsWith("-")) return "text-del";
  return "text-muted";
}

// The backend sends at most 600 lines, ending in DIFF_TRUNCATED when it cut more.
function DiffView({ text }: { text: string | null }) {
  if (text === null)
    return <div className="py-1 pl-5 text-[11px] text-faint">Loading diff…</div>;
  if (text.trim() === "")
    return <div className="py-1 pl-5 text-[11px] text-faint">No textual changes</div>;
  return (
    <pre className="mt-0.5 mb-1 ml-5 overflow-x-auto rounded border border-edge bg-surface px-2 py-1 font-mono text-[10.5px] leading-[15px] select-text">
      {text.split("\n").map((ln, i) => (
        <div key={i} className={diffLineClass(ln)}>
          {ln || " "}
        </div>
      ))}
    </pre>
  );
}

// Memoized (as is WorkingChanges): the list re-renders as it scrolls, and these
// render every file row and any open 600-line diff. Their props are stable.
const DetailPanel = memo(function DetailPanel({
  top,
  repoId,
  detail,
  onToast,
}: {
  top: number;
  repoId: string;
  detail: CommitDetail | null;
  onToast: (msg: string) => void;
}) {
  const [openDiff, setOpenDiff] = useState<string | null>(null);
  const [diffText, setDiffText] = useState<string | null>(null);

  // Collapse any open diff when the panel switches to another commit.
  const hash = detail?.hash;
  useEffect(() => {
    setOpenDiff(null);
    setDiffText(null);
  }, [hash]);

  // Identifies the diff currently on screen. The panel is reused across commits
  // (expandedHash swaps without unmounting), so the guard needs the hash too.
  const openKeyRef = useRef<string | null>(null);
  openKeyRef.current = hash && openDiff ? `${hash}\n${openDiff}` : null;

  const toggleDiff = (path: string) => {
    if (!hash) return;
    if (openDiff === path) {
      setOpenDiff(null);
      setDiffText(null);
      return;
    }
    setOpenDiff(path);
    setDiffText(null); // DiffView renders its loading state on null
    const key = `${hash}\n${path}`;
    diffCommitFile(repoId, hash, path)
      .then((t) => {
        if (openKeyRef.current === key) setDiffText(t);
      })
      .catch((e: unknown) => {
        onToast(String(e));
        if (openKeyRef.current === key) setOpenDiff(null);
      });
  };

  return (
    <div
      className="absolute inset-x-0 z-10 overflow-y-auto border-y border-edge bg-panel2 px-3 py-2"
      style={{ top, height: DETAIL_H }}
      onContextMenu={(e) => e.stopPropagation()}
    >
      {!detail ? (
        <div className="text-[11px] text-faint">Loading…</div>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <button
              title="Copy full hash"
              className="max-w-full cursor-pointer truncate rounded-sm font-mono text-[11px] text-muted hover:bg-hover hover:text-fg"
              onClick={() => {
                void navigator.clipboard.writeText(detail.hash);
                onToast("Hash copied");
              }}
            >
              {detail.hash}
            </button>
          </div>
          <div className="mt-1.5 text-[12px] font-medium select-text">{detail.subject}</div>
          {detail.body.trim() !== "" && (
            <pre className="mt-1 font-sans text-[11.5px] whitespace-pre-wrap text-muted select-text">
              {detail.body.trim()}
            </pre>
          )}
          <div className="mt-1.5 text-[11px] text-muted select-text">
            {`${detail.authorName} <${detail.authorEmail}>`}
            <span className="mx-1 text-faint">·</span>
            {new Date(detail.timestamp * 1000).toLocaleString()}
          </div>
          <div className="mt-2 border-t border-edge pt-1.5">
            {detail.files.length === 0 ? (
              <div className="text-[11px] text-faint">No files changed</div>
            ) : (
              detail.files.map((f) => (
                <div key={f.path}>
                  <FileRow f={f} onToggleDiff={() => toggleDiff(f.path)} />
                  {openDiff === f.path && <DiffView text={diffText} />}
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
});

/**
 * Pinned, expandable working-tree panel: staged (index) and unstaged (worktree +
 * untracked) changes. Hidden when the tree is clean. Rows can be staged/unstaged,
 * discarded (with a confirm — destructive), and expanded to show their diff.
 * Refetches on repo change, external refresh, and each time it's opened — the
 * .git watcher misses raw file edits, so opening acts as a manual refresh.
 */
const ROW_PAGE = 200;

const WorkingChanges = memo(function WorkingChanges({
  repoId,
  worktreePath,
  refreshKey,
  confirmActions,
  onToast,
  onChanged,
}: {
  repoId: string;
  worktreePath?: string;
  refreshKey: number;
  confirmActions: boolean;
  onToast: (msg: string) => void;
  onChanged: () => void;
}) {
  const [status, setStatus] = useState<WorkingStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [openDiff, setOpenDiff] = useState<string | null>(null); // "s:path" / "u:path"
  const [diffText, setDiffText] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // ponytail: rows rendered per section. Rendering all of a 60k-file status at once
  // froze the UI; virtualize the list if paging through "Show more" gets tedious.
  const [rowCap, setRowCap] = useState(ROW_PAGE);
  // A codebase-affecting action is armed and awaiting tick/cross confirmation.
  // Only one at a time; `run` carries the intent, `label` names it, `danger` reddens the tick.
  const [pending, setPending] = useState<{
    id: string;
    label: string;
    run: () => void;
    danger?: boolean;
  } | null>(null);
  const openDiffRef = useRef<string | null>(null);
  openDiffRef.current = openDiff;
  // Status, the open diff and an armed confirm all belong to ONE (repo, worktree).
  // Rows render with the CURRENT repoId/worktreePath, so anything left over from a
  // superseded target cross-targets its actions — a stale row's Discard would
  // destroy uncommitted work in the repo the user is now looking at.
  const target = `${repoId}\n${worktreePath ?? ""}`;
  const targetRef = useRef(target);
  targetRef.current = target;

  // Latest load wins: two refreshes of one target can finish out of order.
  const loadSeq = useRef(0);
  const load = useCallback(() => {
    const t = targetRef.current;
    const seq = ++loadSeq.current;
    getStatus(repoId, worktreePath)
      .then((s) => {
        if (targetRef.current === t && loadSeq.current === seq) setStatus(s);
      })
      .catch((e: unknown) => onToast(String(e)));
  }, [repoId, worktreePath, onToast]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);
  // A reload can move/remove rows. Keep the open diff and any armed confirm as
  // long as their row still exists (background watcher events must not yank the
  // diff the user is reading); refresh the diff text since content may have
  // changed. Only rows that vanished get collapsed/disarmed.
  useEffect(() => {
    if (!status) return;
    const find = (key: string) =>
      (key.startsWith("s:") ? status.staged : status.unstaged).find(
        (f) => f.path === key.slice(2),
      );
    setPending((p) => {
      if (!p) return null;
      if (p.id === "all:staged") return status.staged.length > 0 ? p : null;
      if (p.id === "all:unstaged") return status.unstaged.length > 0 ? p : null;
      return find(p.id) ? p : null;
    });
    const key = openDiffRef.current;
    if (!key) return;
    const f = find(key);
    if (!f) {
      setOpenDiff(null);
      setDiffText(null);
      return;
    }
    diffFile(repoId, f.path, key.startsWith("s:"), f.status === "?", worktreePath)
      .then((t) => {
        if (openDiffRef.current === key) setDiffText(t);
      })
      .catch(() => {}); // stale text is fine; the next toggle refetches
  }, [status, repoId, worktreePath]);
  // ...but a TARGET switch invalidates all of it. `run` captured repoId/worktreePath
  // at arm time, so an armed confirm that survives would fire at the old target —
  // irreversible loss somewhere the user isn't looking. Declared after the pruning
  // effect so these nulls win over the updates it queues from the stale status.
  useEffect(() => {
    setStatus(null);
    setOpenDiff(null);
    setDiffText(null);
    setPending(null);
    setActionError(null);
    setRowCap(ROW_PAGE);
  }, [repoId, worktreePath]);

  const staged = status?.staged ?? [];
  const unstaged = status?.unstaged ?? [];
  if (staged.length + unstaged.length === 0) return null;

  const act = (p: Promise<void>, ok: string) => {
    setActionError(null);
    return p.then(() => {
      onToast(ok);
      onChanged();
    }).catch((e: unknown) => {
      const message = String(e);
      if (targetRef.current === target) setActionError(message);
      onToast(message);
    });
  };

  // Confirmation on → arm a tick/cross; off → run the action immediately.
  // Danger actions (discard — irreversible data loss) ALWAYS arm, regardless of
  // the setting: the toggle only relaxes reversible actions like stage/unstage.
  const arm = (o: NonNullable<typeof pending>) =>
    confirmActions || o.danger ? setPending(o) : o.run();

  const toggleDiff = (key: string, f: FileChange, isStaged: boolean) => {
    if (openDiff === key) {
      setOpenDiff(null);
      setDiffText(null);
      return;
    }
    setOpenDiff(key);
    setDiffText(null);
    diffFile(repoId, f.path, isStaged, f.status === "?", worktreePath)
      .then((t) => {
        if (openDiffRef.current === key) setDiffText(t);
      })
      .catch((e: unknown) => onToast(String(e)));
  };

  // Tick/cross that replaces an action's button(s) once armed.
  const confirmUI = (p: NonNullable<typeof pending>) => (
    <>
      <span className="text-[10px] text-faint">{p.label}?</span>
      <button
        title="Confirm"
        onClick={(e) => {
          e.stopPropagation();
          setPending(null);
          p.run();
        }}
        className={`rounded px-1 text-[11px] leading-[15px] ${
          p.danger ? "text-del hover:bg-del/10" : "text-good hover:bg-good/10"
        }`}
      >
        ✓
      </button>
      <button
        title="Cancel"
        onClick={(e) => {
          e.stopPropagation();
          setPending(null);
        }}
        className="rounded px-1 text-[11px] leading-[15px] text-muted hover:bg-hover"
      >
        ✕
      </button>
    </>
  );

  const renderFile = (f: FileChange, isStaged: boolean) => {
    const key = `${isStaged ? "s" : "u"}:${f.path}`;
    const armed = pending?.id === key;
    const conflict = f.status === "U"; // staging a conflict = git add = mark resolved
    const actions = armed ? (
      confirmUI(pending)
    ) : isStaged ? (
      <ActBtn
        label="Unstage"
        title="Unstage"
        onClick={() =>
          arm({
            id: key,
            label: "Unstage",
            run: () => act(unstageFiles(repoId, [f.path], worktreePath), "Unstaged"),
          })
        }
      />
    ) : (
      <>
        <ActBtn
          label={conflict ? "Resolve" : "Stage"}
          title={conflict ? "Mark resolved (git add)" : "Stage"}
          onClick={() =>
            arm({
              id: key,
              label: conflict ? "Mark resolved" : "Stage",
              run: () =>
                act(
                  stageFiles(repoId, [f.path], worktreePath),
                  conflict ? "Marked resolved" : "Staged",
                ),
            })
          }
        />
        <ActBtn
          label="Discard"
          title="Discard changes"
          danger
          onClick={() =>
            arm({
              id: key,
              label: "Discard",
              danger: true,
              run: () => act(discardFiles(repoId, [f.path], f.status === "?", worktreePath), "Discarded"),
            })
          }
        />
      </>
    );
    return (
      <div key={key}>
        <FileRow
          f={f}
          actions={actions}
          actionsVisible={armed}
          onToggleDiff={() => toggleDiff(key, f, isStaged)}
        />
        {openDiff === key && <DiffView text={diffText} />}
      </div>
    );
  };

  const sectionHeader = (id: string, label: string, allLabel: string, onAll: () => void, mt: boolean) => (
    <div className={`mb-0.5 flex items-center gap-1.5 ${mt ? "mt-2" : ""}`}>
      <span className="text-[10px] font-semibold tracking-wide text-faint uppercase">
        {label}
      </span>
      {pending?.id === id ? (
        confirmUI(pending)
      ) : (
        <button
          className="text-[10px] text-faint hover:text-fg"
          onClick={() => arm({ id, label: allLabel, run: onAll })}
        >
          {allLabel}
        </button>
      )}
    </div>
  );

  const showMore = (total: number) =>
    total > rowCap && (
      <button
        className="py-0.5 text-[10px] text-faint hover:text-fg"
        onClick={() => setRowCap((c) => c + ROW_PAGE)}
      >
        Show {Math.min(ROW_PAGE, total - rowCap)} more ({total - rowCap} hidden)
      </button>
    );

  return (
    <div className="shrink-0 border-b border-edge">
      <button
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-hover"
        onClick={() => setOpen((v) => (v ? false : (load(), true)))}
      >
        <span className="w-2 shrink-0 text-[9px] text-faint">{open ? "▾" : "▸"}</span>
        <span className="h-2 w-2 shrink-0 rounded-full bg-warn" />
        <span className="text-[12px] font-medium">Uncommitted changes</span>
        <span className="text-[11px] text-faint">
          {[
            staged.length > 0 ? `${staged.length} staged` : null,
            unstaged.length > 0 ? `${unstaged.length} unstaged` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </button>
      {open && (
        <div className="max-h-[360px] overflow-y-auto border-t border-edge bg-panel2 px-3 py-2">
          {actionError && (
            <div role="alert" className="mb-2 whitespace-pre-wrap break-words rounded border border-del/30 bg-del/10 px-2 py-1.5 text-[11px] text-del">
              {actionError}
            </div>
          )}
          {staged.length > 0 && (
            <>
              {sectionHeader(
                "all:staged",
                "Staged",
                "Unstage all",
                () => act(unstageFiles(repoId, staged.map((f) => f.path), worktreePath), "Unstaged all"),
                false,
              )}
              {staged.slice(0, rowCap).map((f) => renderFile(f, true))}
              {showMore(staged.length)}
            </>
          )}
          {unstaged.length > 0 && (
            <>
              {sectionHeader(
                "all:unstaged",
                "Unstaged",
                "Stage all",
                // Stage current changes from the root; cached paths may have disappeared.
                () => act(stageFiles(repoId, ["."], worktreePath), "Staged all"),
                staged.length > 0,
              )}
              {unstaged.slice(0, rowCap).map((f) => renderFile(f, false))}
              {showMore(unstaged.length)}
            </>
          )}
        </div>
      )}
      {open && (
        <CommitBox
          key={target}
          repoId={repoId}
          worktreePath={worktreePath}
          stagedCount={staged.length}
          onToast={onToast}
          onChanged={onChanged}
        />
      )}
    </div>
  );
});

export const CommitGraph = memo(function CommitGraph({
  repoId,
  worktreePath,
  refs,
  pageSize,
  refreshKey,
  confirmActions,
  theme,
  search,
  onToast,
  onChanged,
}: {
  repoId: string;
  worktreePath?: string;
  refs: string[];
  pageSize: number;
  refreshKey: number;
  confirmActions: boolean;
  theme: ThemeName;
  search: string; // raw text from the header's search box
  onToast: (msg: string) => void;
  onChanged: () => void;
}) {
  const [commits, setCommits] = useState<CommitInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [done, setDone] = useState(false);
  // First row under the viewport's top edge, not raw scrollTop: the list renders
  // when this changes (every 28 px), not on every scroll event.
  const [scrollRow, setScrollRow] = useState(0);
  const [viewH, setViewH] = useState(400);
  const [expandedHash, setExpandedHash] = useState<string | null>(null);
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; commit: CommitInfo } | null>(null);
  const [prompt, setPrompt] = useState<{ x: number; y: number; hash: string } | null>(null);
  const [query, setQuery] = useState(""); // debounced `search`; drives the log query
  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);
  // A filtered log has gaps, so lanes can't connect — the rail is hidden while searching.
  const searching = query !== "";

  const containerRef = useRef<HTMLDivElement>(null);
  const loadingMoreRef = useRef(false);
  // Bumped on every repo/refs switch; in-flight loadMore pages from a previous
  // query check it before appending (else they'd land in the new list).
  const queryGenRef = useRef(0);
  const expandedHashRef = useRef<string | null>(null);
  expandedHashRef.current = expandedHash;
  const lenRef = useRef(0);
  lenRef.current = commits.length;
  const commitsRef = useRef(commits);
  commitsRef.current = commits;
  // How deep the user is, for sizing a refresh (rows down to the viewport's bottom).
  const depthRef = useRef(0);

  // Array identity changes each render; a joined key drives the reload effect. \n can't appear in a ref name.
  const refsKey = refs.join("\n");

  // Initial load / branch or repo switch: reset everything.
  useEffect(() => {
    let live = true;
    queryGenRef.current += 1;
    setCommits([]);
    setDone(false);
    setLoading(true);
    setExpandedHash(null);
    setDetail(null);
    setScrollRow(0);
    containerRef.current?.scrollTo(0, 0);
    getLog(repoId, refs, 0, pageSize, query)
      .then((cs) => {
        if (!live) return;
        setCommits(cs);
        setDone(cs.length < pageSize);
      })
      .catch((e: unknown) => {
        if (live) onToast(String(e)); // a superseded search is killed: not news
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
  const seenRefreshKey = useRef(refreshKey);
  useEffect(() => {
    // Mount (incl. returning from Settings): the load effect above already fetches.
    if (refreshKey === seenRefreshKey.current) return;
    seenRefreshKey.current = refreshKey;
    const limit = Math.max(pageSize, Math.ceil(depthRef.current / pageSize) * pageSize);
    let live = true;
    // Deps are [refreshKey] alone, so `live` never trips on a repo/refs switch —
    // only the generation catches a page fetched for the previous target.
    const gen = queryGenRef.current;
    getLog(repoId, refs, 0, limit, query)
      .then((cs) => {
        if (!live || gen !== queryGenRef.current) return;
        setDone(cs.length < limit);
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

  // Searching hides the rail, and a filtered list's missing parents made this
  // quadratic: 415 ms per page at 2,000 results (measured). Otherwise a loaded page
  // continues the previous layout instead of redoing it (loadMore appends).
  const layoutRef = useRef<{ commits: CommitInfo[]; layout: GraphLayout } | null>(null);
  const { rows, maxLanes } = useMemo(() => {
    if (searching) return NO_LAYOUT;
    const p = layoutRef.current;
    const n = p?.commits.length ?? 0;
    const appended = p && n > 0 && n <= commits.length && p.commits[n - 1] === commits[n - 1];
    const layout = appended ? layoutGraph(commits, p.layout) : layoutGraph(commits);
    layoutRef.current = { commits, layout };
    return layout;
  }, [commits, searching]);
  const fullRailW = maxLanes * LANE_W + 4;
  // User-dragged rail width; null = auto (capped at MAX_RAIL_LANES). Never wider than the graph needs.
  const [railOverride, setRailOverride] = useState<number | null>(() => {
    const n = Number(localStorage.getItem("bv.railWidth"));
    return n > 0 ? n : null;
  });
  const railW = Math.min(railOverride ?? Math.min(maxLanes, MAX_RAIL_LANES) * LANE_W + 4, fullRailW);
  const startRailResize = (e: MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = railW;
    const move = (ev: globalThis.MouseEvent) =>
      setRailOverride(Math.min(Math.max(startW + ev.clientX - startX, LANE_W + 4), fullRailW));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      setRailOverride((w) => {
        if (w !== null) localStorage.setItem("bv.railWidth", String(w));
        return w;
      });
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  const resetRail = () => {
    setRailOverride(null);
    localStorage.removeItem("bv.railWidth");
  };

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

  const toggleExpand = (c: CommitInfo) => {
    if (expandedHash === c.hash) {
      setExpandedHash(null);
      setDetail(null);
      return;
    }
    setExpandedHash(c.hash);
    setDetail(null);
    getCommit(repoId, c.hash)
      .then((d) => {
        if (expandedHashRef.current === d.hash) setDetail(d);
      })
      .catch((e: unknown) => {
        onToast(String(e));
        if (expandedHashRef.current === c.hash) setExpandedHash(null);
      });
  };

  const openMenu = (e: MouseEvent, c: CommitInfo) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, commit: c });
  };

  const copy = (text: string, ok: string) => {
    void navigator.clipboard.writeText(text);
    onToast(ok);
  };

  const menuItems = (m: { x: number; y: number; commit: CommitInfo }): MenuItem[] => [
    { label: "Copy hash", onClick: () => copy(m.commit.hash, "Hash copied") },
    { label: "Copy message", onClick: () => copy(m.commit.subject, "Message copied") },
    {
      label: "Create branch here…",
      onClick: () => setPrompt({ x: m.x, y: m.y, hash: m.commit.hash }),
    },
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

  // ---- virtualization math (single expandable detail panel shifts rows below it)
  const expIdx = expandedHash === null ? -1 : commits.findIndex((c) => c.hash === expandedHash);
  const scrollTop = scrollRow * ROW_H; // ≤ 1 row above the real top; OVERSCAN covers it
  // A refresh must keep the expanded commit too, or its panel would vanish.
  depthRef.current = Math.max(Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN, expIdx + 1);
  const detailOffset = expIdx >= 0 ? DETAIL_H : 0;
  const totalH = commits.length * ROW_H + detailOffset + (done ? 0 : ROW_H);
  const rowTop = (i: number) => i * ROW_H + (expIdx >= 0 && i > expIdx ? DETAIL_H : 0);
  const first = Math.max(0, Math.floor((scrollTop - detailOffset) / ROW_H) - OVERSCAN);
  const last = Math.min(commits.length - 1, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN);

  const visible: ReactNode[] = [];
  for (let i = first; i <= last; i++) {
    const c = commits[i];
    const row = rows[i]; // undefined while searching (no layout)
    if (!c) break;
    const isExpanded = i === expIdx;
    const pills = c.refs.slice(0, 2);
    const extraPills = c.refs.length - pills.length;
    visible.push(
      <div
        key={c.hash}
        className={`absolute inset-x-0 flex cursor-default items-center gap-1.5 pr-2 ${
          isExpanded ? "bg-sel" : "hover:bg-hover"
        }`}
        style={{ top: rowTop(i), height: ROW_H }}
        onClick={() => toggleExpand(c)}
        onContextMenu={(e) => openMenu(e, c)}
      >
        {row ? <Rail row={row} railW={railW} theme={theme} /> : <span className="w-1.5 shrink-0" />}
        <span className="min-w-0 flex-1 truncate text-[12px]" title={c.subject}>
          {c.subject}
        </span>
        {pills.map((r) => (
          <RefPill key={r} r={r} theme={theme} onCopy={(n) => copy(n, "Name copied")} />
        ))}
        {extraPills > 0 && (
          <span className="group/refs relative shrink-0 cursor-help rounded-sm bg-panel2 px-1 text-[9px] leading-[14px] text-faint transition-colors hover:text-fg">
            +{extraPills}
            <span className="absolute top-full right-0 z-20 mt-1 hidden before:absolute before:inset-x-0 before:-top-1.5 before:h-1.5 min-w-max flex-col items-start gap-1 rounded-md border border-edge bg-panel p-1.5 shadow-xl shadow-black/20 group-hover/refs:flex">
              {c.refs.slice(2).map((r) => (
                <RefPill key={r} r={r} theme={theme} full onCopy={(n) => copy(n, "Name copied")} />
              ))}
            </span>
          </span>
        )}
        <button
          title="Copy full hash"
          onClick={(e) => {
            e.stopPropagation(); // don't toggle the row
            copy(c.hash, "Hash copied");
          }}
          className="shrink-0 cursor-pointer rounded-sm font-mono text-[10px] text-faint tabular-nums hover:bg-hover hover:text-fg"
        >
          {c.hash.slice(0, 7)}
        </button>
        <span className="w-[26px] shrink-0 text-right text-[10px] whitespace-nowrap text-faint tabular-nums">
          {relTime(c.timestamp)}
        </span>
      </div>,
    );
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <WorkingChanges
        repoId={repoId}
        worktreePath={worktreePath}
        refreshKey={refreshKey}
        confirmActions={confirmActions}
        onToast={onToast}
        onChanged={onChanged}
      />
      <div className="relative min-h-0 flex-1">
      {/* Container stays mounted across empty/loading states so the ResizeObserver keeps tracking. */}
      <div ref={containerRef} className="h-full overflow-y-auto" onScroll={onScroll}>
        {commits.length === 0 ? (
          <div className="flex h-full items-center justify-center text-[12px] text-faint">
            {loading ? "Loading commits…" : searching ? "No matching commits" : "No commits"}
          </div>
        ) : (
          <div className="relative" style={{ height: totalH }}>
            {visible}
            {expIdx >= 0 && (
              <DetailPanel
                top={rowTop(expIdx) + ROW_H}
                repoId={repoId}
                detail={detail}
                onToast={onToast}
              />
            )}
            {!done && (
              <div
                className="absolute inset-x-0 flex items-center justify-center text-[11px] text-faint"
                style={{ top: totalH - ROW_H, height: ROW_H }}
              >
                Loading more…
              </div>
            )}
          </div>
        )}
      </div>
      {commits.length > 0 && !searching && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize commit graph"
          title="Drag to resize graph · double-click to reset"
          onMouseDown={startRailResize}
          onDoubleClick={resetRail}
          className="absolute inset-y-0 z-[5] w-[3px] cursor-col-resize hover:bg-accent/50 active:bg-accent/70"
          style={{ left: railW - 1 }}
        />
      )}

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu)} onClose={() => setMenu(null)} />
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
    </div>
  );
});
