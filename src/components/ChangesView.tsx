import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  diffFile,
  discardFiles,
  getStatus,
  stageFiles,
  unstageFiles,
  type FileChange,
  type WorkingStatus,
} from "../lib/ipc";
import { cached, remember } from "../lib/cache";
import { CommitBox } from "./CommitBox";
import { DiffView, FileRow, statusColor } from "./diff";
import { parseDiff } from "../lib/parseDiff";
import { Icon } from "./Icon";

/**
 * The working-tree status of one (repo, worktree). Owned by App so the tab badge,
 * the History banner and the Changes tab share one `git status` per refresh.
 * Never pairs a target with another target's rows — a stale row's Discard would
 * destroy work in the worktree the user is now looking at. Until this target's
 * read lands it shows the target's own last status (from an earlier visit), else
 * null.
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
        remember(`status:${t}`, status);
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
  return {
    status: mine?.status ?? cached<WorkingStatus>(`status:${target}`) ?? null,
    error: mine?.error ?? null,
    reload,
  };
}

export function changeCount(s: WorkingStatus | null): number {
  if (!s) return 0;
  const paths = new Set<string>();
  for (const f of s.staged) paths.add(f.path);
  for (const f of s.unstaged) paths.add(f.path);
  return paths.size;
}

const ROW_PAGE = 200;

type Key = string; // "s:path" (staged) / "u:path" (unstaged)
type Pending = { id: string; label: string; run: () => void; danger?: boolean };

/**
 * The Changes tab: unmerged, staged and unstaged files beside the selected file's
 * diff, with the commit form pinned under the list. In the popover the list fills
 * the pane and a file opens its diff in place (Back or Escape returns). Rows stage
 * and unstage in place; discarding (destructive) always asks first. Mounting
 * reloads: the .git watcher misses raw file edits, so opening the tab refreshes.
 */
export function ChangesView({
  repoId,
  worktreePath,
  branch,
  status,
  statusError,
  reload,
  confirmActions,
  onViewHistory,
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
  onViewHistory: () => void;
  onToast: (msg: string) => void;
  onChanged: () => void;
}) {
  const [picked, setPicked] = useState<Key | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  // `error` with no text: the load failed; with text: a refresh failed, so the
  // text shown may be out of date.
  const [diff, setDiff] = useState<{ key: Key; text: string | null; error?: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // ponytail: rows rendered per section. Rendering all of a 60k-file status at once
  // froze the UI; virtualize the list if paging through "Show more" gets tedious.
  const [rowCap, setRowCap] = useState(ROW_PAGE);
  // A codebase-affecting action armed and awaiting tick/cross confirmation. One at
  // a time; `run` carries the intent, `label` names it, `danger` reddens the tick.
  const [pending, setPending] = useState<Pending | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const target = `${repoId}\n${worktreePath ?? ""}`;
  const targetRef = useRef(target);
  targetRef.current = target;

  useEffect(() => {
    reload();
  }, [reload]);

  const staged = status?.staged ?? [];
  const unstagedAll = status?.unstaged ?? [];
  const { conflicts, unstaged } = useMemo(() => {
    const files = status?.unstaged ?? [];
    const conflicts = files.filter((f) => f.status === "U");
    return { conflicts, unstaged: conflicts.length ? files.filter((f) => f.status !== "U") : files };
  }, [status]);
  const find = (key: Key) => {
    const path = key.slice(2);
    return (key.startsWith("s:") ? staged : unstagedAll).find((f) => f.path === path);
  };
  // Selection: the user's pick while it exists, else first conflict, staged, unstaged.
  const first = conflicts[0] ?? null;
  const pickedFile = picked ? find(picked) : undefined;
  const selKey: Key | null = pickedFile
    ? picked
    : first
      ? `u:${first.path}`
      : staged[0]
        ? `s:${staged[0].path}`
        : unstaged[0]
          ? `u:${unstaged[0].path}`
          : null;
  const sel = pickedFile ?? (selKey ? find(selKey) : undefined);

  // Load the selected file's diff; reload it when the status changes (the content
  // may have), keeping the old text on screen meanwhile.
  useEffect(() => {
    if (!selKey || !sel) return setDiff(null);
    let live = true;
    setDiff((d) => (d?.key === selKey ? d : { key: selKey, text: null }));
    diffFile(repoId, sel.path, selKey.startsWith("s:"), sel.status === "?", worktreePath)
      .then((text) => {
        if (live) setDiff({ key: selKey, text });
      })
      .catch((e: unknown) => {
        if (live)
          setDiff((d) => ({
            key: selKey,
            text: d?.key === selKey ? d.text : null,
            error: String(e),
          }));
      });
    return () => {
      live = false;
    };
  }, [selKey, sel?.status, status, repoId, worktreePath]); // eslint-disable-line react-hooks/exhaustive-deps

  // A reload can remove rows: disarm a confirm whose row is gone.
  useEffect(() => {
    if (!status) return;
    setPending((p) => {
      if (!p) return null;
      if (p.id === "all:staged") return status.staged.length > 0 ? p : null;
      if (p.id === "all:unstaged") return status.unstaged.some((f) => f.status !== "U") ? p : null;
      return find(p.id.replace(/^discard:/, "")) ? p : null;
    });
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  // ...but a TARGET switch invalidates all of it. `run` captured repoId/worktreePath
  // at arm time, so an armed confirm that survives would fire at the old target —
  // irreversible loss somewhere the user isn't looking. Declared after the pruning
  // effect so these nulls win over the updates it queues from the stale status.
  useEffect(() => {
    setPicked(null);
    setDetailOpen(false);
    setPending(null);
    setActionError(null);
    setRowCap(ROW_PAGE);
  }, [repoId, worktreePath]);

  // Nothing left to show (e.g. the last file discarded): back to the list, since the
  // empty pane has no Back button and the list would stay hidden behind it.
  useEffect(() => {
    if (status && !selKey) setDetailOpen(false);
  }, [status, selKey]);

  // Escape returns the popover from a diff to the list.
  useEffect(() => {
    if (!detailOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDetailOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detailOpen]);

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
  const arm = (o: Pending) => (confirmActions || o.danger ? setPending(o) : o.run());

  // Tick/cross that replaces an action's button(s) once armed.
  const confirmUI = (p: Pending) => (
    <span className="row" style={{ gap: 2 }}>
      <span className="hint">{p.label}?</span>
      <button
        className={`ib sm ${p.danger ? "red" : "green"}`}
        title="Confirm"
        onClick={() => {
          setPending(null);
          p.run();
        }}
      >
        <Icon name="check" size={14} />
      </button>
      <button className="ib sm" title="Cancel" onClick={() => setPending(null)}>
        <Icon name="x" size={14} />
      </button>
    </span>
  );

  const stage = (f: FileChange, key: Key) =>
    arm({
      id: key,
      label: f.status === "U" ? "Mark resolved" : "Stage",
      run: () =>
        act(
          stageFiles(repoId, [f.path], worktreePath),
          f.status === "U" ? "Marked resolved" : "Staged",
        ),
    });
  const unstage = (f: FileChange, key: Key) =>
    arm({
      id: key,
      label: "Unstage",
      run: () => act(unstageFiles(repoId, [f.path], worktreePath), "Unstaged"),
    });

  const discard = (f: FileChange, key: Key) =>
    arm({
      id: `discard:${key}`,
      label: "Discard",
      danger: true,
      run: () => act(discardFiles(repoId, [f.path], f.status === "?", worktreePath), "Discarded"),
    });

  const row = (f: FileChange, isStaged: boolean) => {
    const key: Key = `${isStaged ? "s" : "u"}:${f.path}`;
    const armedP =
      pending && (pending.id === key || pending.id === `discard:${key}`) ? pending : null;
    const conflict = f.status === "U"; // staging a conflict = git add = mark resolved
    const name = f.path.split("/").pop();
    return (
      <FileRow
        key={key}
        f={f}
        selected={key === selKey}
        statusLast
        onToggleDiff={() => {
          setPicked(key);
          setDetailOpen(true);
        }}
        actionsVisible={!!armedP}
        actions={
          armedP ? (
            confirmUI(armedP)
          ) : conflict ? (
            <button
              className="btn tight"
              title="Mark resolved (git add)"
              onClick={() => stage(f, key)}
            >
              Resolve
            </button>
          ) : (
            <>
              {!isStaged && (
                <button
                  className="ib sm"
                  title={`Discard changes to ${name}`}
                  onClick={() => discard(f, key)}
                >
                  <Icon name="reset" size={13} />
                </button>
              )}
              <button
                className="ib sm"
                title={`${isStaged ? "Unstage" : "Stage"} ${name}`}
                onClick={() => (isStaged ? unstage(f, key) : stage(f, key))}
              >
                <Icon name={isStaged ? "minus" : "plus"} size={14} />
              </button>
            </>
          )
        }
      />
    );
  };

  const showMore = (total: number) =>
    total > rowCap && (
      <button className="btn tight" onClick={() => setRowCap((c) => c + ROW_PAGE)}>
        Show {Math.min(ROW_PAGE, total - rowCap)} more ({total - rowCap} hidden)
      </button>
    );

  // Cursor/VS Code-style group: chevron + title (collapses), hover actions, count.
  const section = (
    id: "conflicts" | "staged" | "unstaged",
    label: string,
    files: FileChange[],
    all?: { label: string; icon: "plus" | "minus"; run: () => void },
  ) => {
    const open = !collapsed[id];
    const armed = pending?.id === `all:${id}`;
    return (
      <>
        <div className={`scmgroup ${id === "conflicts" ? "red" : ""}`}>
          <button
            className="toggle"
            aria-expanded={open}
            onClick={() => setCollapsed((c) => ({ ...c, [id]: open }))}
          >
            <Icon name={open ? "down" : "right"} size={13} />
            <span className="ellipsis">{label}</span>
          </button>
          {all && files.length > 0 && (
            <span className={`acts row ${armed ? "shown" : ""}`}>
              {armed ? (
                confirmUI(pending)
              ) : (
                <button
                  className="ib sm"
                  title={all.label}
                  onClick={() => arm({ id: `all:${id}`, label: all.label, run: all.run })}
                >
                  <Icon name={all.icon} size={14} />
                </button>
              )}
            </span>
          )}
          <span className="count">{files.length}</span>
        </div>
        {open && (
          <div className="padlist">
            {files.length === 0 ? (
              <div className="meta nofiles">No changes</div>
            ) : (
              files.slice(0, rowCap).map((f) => row(f, id === "staged"))
            )}
            {showMore(files.length)}
          </div>
        )}
      </>
    );
  };

  const shown = diff?.key === selKey ? diff : null;
  const text = shown?.text ?? null;
  const hunks = useMemo(() => (text ? parseDiff(text).filter((h) => h.head).length : 0), [text]);
  const selStaged = selKey?.startsWith("s:") ?? false;

  return (
    <div className={`stack grow changeswrap ${detailOpen ? "detail-open" : ""}`}>
      {(actionError || statusError) && (
        <div className="opbanner" role="alert">
          <p className="red break-words whitespace-pre-wrap select-text">
            {actionError ?? statusError}
          </p>
        </div>
      )}
      <div className="splitview grow">
        <aside className="side fileside editlist scm">
          <div className="scmhead">
            <Icon name="branch" size={13} />
            <span className="ellipsis grow" title={worktreePath}>
              {branch ?? "detached HEAD"}
            </span>
            <button className="ib sm" title="Re-read the working tree" onClick={reload}>
              <Icon name="fetch" size={14} />
            </button>
          </div>
          <CommitBox
            key={target}
            repoId={repoId}
            worktreePath={worktreePath}
            stagedCount={staged.length}
            blocked={conflicts.length > 0 ? "Resolve conflicts to commit" : null}
            onToast={onToast}
            onChanged={onChanged}
          />
          <div className="scroll">
            {status === null ? (
              !statusError && <div className="blank">Reading working tree…</div>
            ) : (
              <>
                {conflicts.length > 0 && section("conflicts", "Merge Changes", conflicts)}
                {staged.length > 0 &&
                  section("staged", "Staged Changes", staged, {
                    label: "Unstage all",
                    icon: "minus",
                    run: () =>
                      act(
                        unstageFiles(
                          repoId,
                          staged.map((f) => f.path),
                          worktreePath,
                        ),
                        "Unstaged all",
                      ),
                  })}
                {section("unstaged", "Changes", unstaged, {
                  label: "Stage all",
                  icon: "plus",
                  // Exactly the listed paths: "." would also `git add` (= mark resolved)
                  // the Unmerged files, committing their conflict markers.
                  run: () =>
                    act(
                      stageFiles(
                        repoId,
                        unstaged.map((f) => f.path),
                        worktreePath,
                      ),
                      "Staged all",
                    ),
                })}
              </>
            )}
          </div>
        </aside>
        {!sel || !selKey ? (
          <section className="stack grow diff">
            <div className="blank grow">
              <Icon name="check" size={26} />
              <h2>{status === null ? "No changes loaded" : "Working tree clean"}</h2>
              <p>Nothing to stage or commit.</p>
              <button className="btn bordered" onClick={onViewHistory}>
                View history
              </button>
            </div>
          </section>
        ) : (
          <section className="stack grow diff" data-sub="diff">
            <div className="bar filebar">
              <button
                className="ib sm only-small"
                title="Show files"
                onClick={() => setDetailOpen(false)}
              >
                <Icon name="back" size={15} />
              </button>
              <span className={`fstatus ${statusColor(sel.status)}`}>{sel.status.charAt(0)}</span>
              <strong className="ellipsis grow" title={sel.path}>
                {sel.path}
              </strong>
              {pending?.id === selKey ? (
                confirmUI(pending)
              ) : sel.status === "U" ? (
                <button className="btn bordered" onClick={() => stage(sel, selKey)}>
                  Mark resolved
                </button>
              ) : (
                <button
                  className="btn bordered"
                  onClick={() => (selStaged ? unstage(sel, selKey) : stage(sel, selKey))}
                >
                  {selStaged ? "Unstage" : "Stage"}
                </button>
              )}
            </div>
            <div className="scroll diffscroll">
              {shown?.error && shown.text === null ? (
                <div className="blank">
                  <p className="red break-words whitespace-pre-wrap select-text">
                    Couldn't load this diff: {shown.error}
                  </p>
                </div>
              ) : (
                <DiffView text={text} />
              )}
            </div>
            <div className="bar slim topline">
              {sel.status === "U" ? (
                <span className="meta red">
                  Unmerged · fix the conflict markers, then mark resolved
                </span>
              ) : (
                <span className="meta">
                  {selStaged ? "Staged" : "Unstaged"} · {hunks} {hunks === 1 ? "hunk" : "hunks"}
                </span>
              )}
              {shown?.error && shown.text !== null && (
                <span className="meta orange" title={shown.error}>
                  · refresh failed, may be out of date
                </span>
              )}
              <div className="grow" />
              {pending?.id === `discard:${selKey}`
                ? confirmUI(pending)
                : !selStaged &&
                  sel.status !== "U" && (
                    <button
                      className="btn tight"
                      onClick={() =>
                        arm({
                          id: `discard:${selKey}`,
                          label: "Discard",
                          danger: true,
                          run: () =>
                            act(
                              discardFiles(repoId, [sel.path], sel.status === "?", worktreePath),
                              "Discarded",
                            ),
                        })
                      }
                    >
                      Discard changes…
                    </button>
                  )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
