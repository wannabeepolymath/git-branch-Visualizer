import { useCallback, useEffect, useRef, useState } from "react";
import {
  diffFile,
  discardFiles,
  getStatus,
  stageFiles,
  unstageFiles,
  type FileChange,
  type WorkingStatus,
} from "../lib/ipc";
import { CommitBox } from "./CommitBox";
import { ActBtn, DiffView, FileRow } from "./diff";

/**
 * The working-tree status of one (repo, worktree). Owned by App so the tab badge,
 * the History banner and the Changes tab share one `git status` per refresh.
 * Returns null while loading and for any target other than the one it loaded,
 * so no render pairs a new target with the previous target's rows — a stale
 * row's Discard would destroy work in the worktree the user is now looking at.
 */
export function useWorkingStatus(
  repoId: string | null,
  worktreePath: string | undefined,
  refreshKey: number,
  onToast: (msg: string) => void,
) {
  const target = `${repoId}\n${worktreePath ?? ""}`;
  const [loaded, setLoaded] = useState<{
    target: string;
    status: WorkingStatus | null;
    error: string | null;
  } | null>(null);
  const targetRef = useRef(target);
  targetRef.current = target;
  // Latest load wins: two refreshes of one target can finish out of order.
  const seq = useRef(0);
  const reload = useCallback(() => {
    if (!repoId) return;
    const t = `${repoId}\n${worktreePath ?? ""}`;
    const n = ++seq.current;
    getStatus(repoId, worktreePath)
      .then((status) => {
        if (targetRef.current === t && seq.current === n)
          setLoaded({ target: t, status, error: null });
      })
      .catch((e: unknown) => {
        // Kept, not just toasted: otherwise the Changes tab reads "loading" forever.
        if (targetRef.current === t && seq.current === n)
          setLoaded((l) => ({
            target: t,
            status: l?.target === t ? l.status : null,
            error: String(e),
          }));
        onToast(String(e));
      });
  }, [repoId, worktreePath, onToast]);
  useEffect(() => {
    reload();
  }, [reload, refreshKey]);
  const mine = loaded?.target === target ? loaded : null;
  return { status: mine?.status ?? null, error: mine?.error ?? null, reload };
}

export const changeCount = (s: WorkingStatus | null) =>
  s ? new Set([...s.staged, ...s.unstaged].map((f) => f.path)).size : 0;

const ROW_PAGE = 200;

/**
 * The Changes tab: staged (index) and unstaged (worktree + untracked) changes,
 * with the commit box pinned below. Rows can be staged/unstaged, discarded (with
 * a confirm — destructive), and expanded to show their diff. Mounting reloads:
 * the .git watcher misses raw file edits, so opening the tab acts as a refresh.
 */
export function ChangesView({
  repoId,
  worktreePath,
  branch,
  status,
  statusError,
  reload,
  confirmActions,
  onToast,
  onChanged,
}: {
  repoId: string;
  worktreePath?: string;
  /** Branch checked out in the worktree; null when detached. */
  branch: string | null;
  status: WorkingStatus | null;
  /** Why the last status read failed (e.g. the worktree's folder is gone). */
  statusError: string | null;
  reload: () => void;
  confirmActions: boolean;
  onToast: (msg: string) => void;
  onChanged: () => void;
}) {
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
  const target = `${repoId}\n${worktreePath ?? ""}`;
  const targetRef = useRef(target);
  targetRef.current = target;

  useEffect(() => {
    reload();
  }, [reload]);

  // A reload can move/remove rows. Keep the open diff and any armed confirm as
  // long as their row still exists (background watcher events must not yank the
  // diff the user is reading); refresh the diff text since content may have
  // changed. Only rows that vanished get collapsed/disarmed.
  useEffect(() => {
    if (!status) return;
    const find = (key: string) =>
      (key.startsWith("s:") ? status.staged : status.unstaged).find((f) => f.path === key.slice(2));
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
    setOpenDiff(null);
    setDiffText(null);
    setPending(null);
    setActionError(null);
    setRowCap(ROW_PAGE);
  }, [repoId, worktreePath]);

  const staged = status?.staged ?? [];
  const unstaged = status?.unstaged ?? [];

  const act = (p: Promise<void>, ok: string) => {
    setActionError(null);
    return p
      .then(() => {
        onToast(ok);
        onChanged();
      })
      .catch((e: unknown) => {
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
              run: () =>
                act(discardFiles(repoId, [f.path], f.status === "?", worktreePath), "Discarded"),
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

  const sectionHeader = (
    id: string,
    label: string,
    count: number,
    allLabel: string,
    onAll: () => void,
    mt: boolean,
  ) => (
    <div className={`mb-0.5 flex items-center gap-1.5 ${mt ? "mt-3" : ""}`}>
      <span className="text-[10px] font-semibold tracking-wide text-faint uppercase">{label}</span>
      <span className="text-[10px] text-faint tabular-nums">{count}</span>
      <span className="flex-1" />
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

  const clean = status !== null && staged.length + unstaged.length === 0;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-edge px-3 text-[11px]">
        <span className="text-faint">On</span>
        <span className="min-w-0 truncate font-mono text-fg" title={worktreePath}>
          {branch ?? "detached HEAD"}
        </span>
        <span className="flex-1" />
        <button
          className="text-faint hover:text-fg"
          title="Re-read the working tree"
          onClick={reload}
        >
          Refresh
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {actionError && (
          <div
            role="alert"
            className="mb-2 rounded border border-del/30 bg-del/10 px-2 py-1.5 text-[11px] break-words whitespace-pre-wrap text-del"
          >
            {actionError}
          </div>
        )}
        {statusError && (
          <div
            role="alert"
            className="mb-2 rounded border border-del/30 bg-del/10 px-2 py-1.5 text-[11px] break-words whitespace-pre-wrap text-del"
          >
            {statusError}
          </div>
        )}
        {status === null ? (
          !statusError && (
            <div className="py-6 text-center text-[12px] text-faint">Reading working tree…</div>
          )
        ) : clean ? (
          <div className="py-10 text-center">
            <div className="text-[12px] text-muted">Working tree clean</div>
            <div className="mt-0.5 text-[11px] text-faint">Nothing to stage or commit</div>
          </div>
        ) : (
          <>
            {staged.length > 0 && (
              <>
                {sectionHeader(
                  "all:staged",
                  "Staged",
                  staged.length,
                  "Unstage all",
                  () =>
                    act(
                      unstageFiles(
                        repoId,
                        staged.map((f) => f.path),
                        worktreePath,
                      ),
                      "Unstaged all",
                    ),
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
                  unstaged.length,
                  "Stage all",
                  // Stage current changes from the root; cached paths may have disappeared.
                  () => act(stageFiles(repoId, ["."], worktreePath), "Staged all"),
                  staged.length > 0,
                )}
                {unstaged.slice(0, rowCap).map((f) => renderFile(f, false))}
                {showMore(unstaged.length)}
              </>
            )}
          </>
        )}
      </div>
      {!clean && status !== null && (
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
}
