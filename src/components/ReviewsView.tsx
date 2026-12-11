import { useCallback, useEffect, useState } from "react";
import { reviewStates, type BranchInfo, type ReviewState } from "../lib/ipc";
import { relTime } from "../lib/relTime";
import { ComparisonBody } from "./CompareView";

const ago = (ms: number) => {
  const t = relTime(Math.floor(ms / 1000));
  return t === "now" ? "just now" : `${t} ago`;
};

/** The last commit a branch was reviewed at, and when. */
export type Checkpoint = { hash: string; at: number };
type Checkpoints = Record<string, Checkpoint>; // by branch

// ponytail: per-machine localStorage, keyed by repo id. Move into Settings if
// checkpoints ever need to sync or survive a webview reset.
const KEY = "bv.reviews";
function readAll(): Record<string, Checkpoints> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Checkpoints>;
  } catch {
    return {};
  }
}
const readRepo = (repoId: string | null): Checkpoints => (repoId ? (readAll()[repoId] ?? {}) : {});

/**
 * Review checkpoints for the active repo, plus each tracked branch's state
 * (tip, commits since the checkpoint), re-read on every refresh.
 */
export function useReviews(
  repoId: string | null,
  refreshKey: number,
  onToast: (m: string) => void,
) {
  const [loaded, setLoaded] = useState<{ repoId: string | null; cps: Checkpoints }>(() => ({
    repoId,
    cps: readRepo(repoId),
  }));
  // Re-read on repo switch during render, so `checkpoints` (and the callbacks
  // that close over it) keep a stable identity between renders.
  if (loaded.repoId !== repoId) setLoaded({ repoId, cps: readRepo(repoId) });
  const checkpoints = loaded.repoId === repoId ? loaded.cps : readRepo(repoId);
  const [states, setStates] = useState<{ key: string; map: Record<string, ReviewState> } | null>(
    null,
  );

  // Applies `change` to what's stored now (not a render-time copy), so two
  // overlapping actions can't drop each other's write. `rid` is the repo the
  // action started in, even if the user has switched since.
  const update = useCallback((rid: string, change: (cur: Checkpoints) => Checkpoints) => {
    const all = readAll();
    const next = change(all[rid] ?? {});
    all[rid] = next;
    localStorage.setItem(KEY, JSON.stringify(all));
    setLoaded((l) => (l.repoId === rid ? { repoId: rid, cps: next } : l));
  }, []);

  const key = `${repoId}\n${JSON.stringify(checkpoints)}`;
  useEffect(() => {
    const entries = Object.entries(checkpoints);
    if (!repoId || entries.length === 0) return setStates({ key, map: {} });
    let live = true;
    reviewStates(
      repoId,
      entries.map(([b, c]) => [c.hash, b]),
    )
      .then((rs) => {
        if (live) setStates({ key, map: Object.fromEntries(entries.map(([b], i) => [b, rs[i]])) });
      })
      .catch((e: unknown) => onToast(String(e)));
    return () => {
      live = false;
    };
  }, [key, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Mark `branch` reviewed up to `hash`, which must be in the branch's history.
   *  Refuses to move an existing checkpoint backwards unless `allowBack` (the
   *  Reviews tab's button, acknowledging a branch that was reset). */
  const mark = useCallback(
    async (branch: string, hash: string, allowBack = false) => {
      if (!repoId) return;
      const rid = repoId;
      const [onBranch] = await reviewStates(rid, [[hash, branch]]);
      if (!onBranch?.tip) throw new Error(`No branch named '${branch}'`);
      if (onBranch.rewritten) {
        onToast(`Not marked: ${hash.slice(0, 7)} isn't on ${branch}`);
        return;
      }
      const cur = readRepo(rid)[branch];
      if (!allowBack && cur && cur.hash !== hash) {
        const [st] = await reviewStates(rid, [[cur.hash, hash]]);
        if (st && st.new === 0 && st.rewritten) {
          onToast(`Not moved: that commit is before your ${branch} checkpoint. Clear it first.`);
          return;
        }
      }
      update(rid, (c) => ({ ...c, [branch]: { hash, at: Date.now() } }));
      onToast(`Marked ${branch} reviewed at ${hash.slice(0, 7)}`);
    },
    [repoId, update, onToast],
  );

  /** Start tracking `branch` at its current tip. */
  const track = useCallback(
    async (branch: string) => {
      if (!repoId) return;
      const rid = repoId;
      const [st] = await reviewStates(rid, [[branch, branch]]);
      if (!st?.tip) throw new Error(`No branch named '${branch}'`);
      const tip = st.tip;
      update(rid, (c) => ({ ...c, [branch]: { hash: tip, at: Date.now() } }));
    },
    [repoId, update],
  );

  const clear = useCallback(
    (branch: string) => {
      if (!repoId) return;
      update(repoId, (c) => {
        const next = { ...c };
        delete next[branch];
        return next;
      });
    },
    [repoId, update],
  );

  const map = states?.key === key ? states.map : {};
  const newTotal = Object.values(map).reduce((n, s) => n + (s?.new ?? 0), 0);
  return { checkpoints, states: map, newTotal, mark, track, clear };
}

/**
 * The Reviews tab: branches you're following, and what landed on each since you
 * last marked it reviewed — commits, files and diffs, with per-file "viewed".
 */
export function ReviewsView({
  repoId,
  branches,
  suggest,
  reviews,
  refreshKey,
  onToast,
}: {
  repoId: string;
  branches: BranchInfo[];
  /** Branch to offer for tracking first (the focused one). */
  suggest: string | null;
  reviews: ReturnType<typeof useReviews>;
  refreshKey: number;
  onToast: (msg: string) => void;
}) {
  const { checkpoints, states, mark, track, clear } = reviews;
  const tracked = Object.keys(checkpoints).sort();
  const [selected, setSelected] = useState<string | null>(null);
  const sel = selected && checkpoints[selected] ? selected : (tracked[0] ?? null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Viewed files belong to one review pass: keyed by branch + checkpoint + tip.
  const [viewed, setViewed] = useState<{ key: string; paths: Set<string> }>({
    key: "",
    paths: new Set(),
  });

  useEffect(() => setError(null), [repoId]);

  const startTracking = (b: string) => {
    const name = b.trim();
    if (!name) return;
    setError(null);
    track(name).then(
      () => {
        setDraft("");
        setSelected(name);
        onToast(`Tracking ${name} — new commits will show up here`);
      },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  };

  const cp = sel ? checkpoints[sel] : null;
  const st = sel ? states[sel] : undefined;
  const viewKey = `${sel}\n${cp?.hash}\n${st?.tip}`;
  const viewedPaths = viewed.key === viewKey ? viewed.paths : new Set<string>();
  const toggleViewed = (path: string) => {
    const next = new Set(viewedPaths);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setViewed({ key: viewKey, paths: next });
  };

  const badge = (b: string) => {
    const s = states[b];
    if (!s) return <span className="text-faint">…</span>;
    if (!s.tip) return <span className="text-del">branch gone</span>;
    if (s.rewritten) return <span className="text-warn">history rewritten</span>;
    return s.new > 0 ? (
      <span className="rounded-full bg-accent-soft px-1.5 leading-[15px] text-accent">
        {s.new} new
      </span>
    ) : (
      <span className="text-faint">up to date</span>
    );
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="max-h-[38%] shrink-0 overflow-y-auto border-b border-edge py-1">
        {tracked.map((b) => (
          <div
            key={b}
            role="button"
            onClick={() => setSelected(b)}
            className={`group flex h-7 cursor-default items-center gap-2 px-3 text-[12px] ${
              b === sel ? "bg-sel text-sel-fg" : "hover:bg-hover"
            }`}
          >
            <span className="min-w-0 flex-1 truncate font-mono">{b}</span>
            <span className="shrink-0 text-[10px]">{badge(b)}</span>
            <button
              title={`Stop tracking ${b}`}
              aria-label={`Stop tracking ${b}`}
              onClick={(e) => {
                e.stopPropagation();
                clear(b);
              }}
              className="shrink-0 rounded px-1 text-[11px] text-faint opacity-0 group-hover:opacity-100 hover:bg-hover hover:text-fg"
            >
              ✕
            </button>
          </div>
        ))}
        <div className="flex items-center gap-1.5 px-3 py-1">
          <input
            value={draft}
            list="bv-review-refs"
            placeholder={tracked.length ? "Track another branch…" : "Branch to track…"}
            aria-label="Branch to track"
            spellCheck={false}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") startTracking(draft);
            }}
            className="h-6 min-w-0 flex-1 rounded border border-edge bg-surface px-1.5 font-mono text-[11px] text-fg outline-none placeholder:font-sans placeholder:text-faint focus:border-accent"
          />
          <button
            disabled={!draft.trim()}
            onClick={() => startTracking(draft)}
            className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-accent hover:bg-hover disabled:opacity-40"
          >
            Track
          </button>
          {suggest && !checkpoints[suggest] && !draft && (
            <button
              onClick={() => startTracking(suggest)}
              className="shrink-0 truncate rounded px-1.5 py-0.5 text-[11px] text-faint hover:bg-hover hover:text-fg"
              title={`Track ${suggest}`}
            >
              + {suggest}
            </button>
          )}
          <datalist id="bv-review-refs">
            {branches.map((b) => (
              <option key={b.name} value={b.name} />
            ))}
          </datalist>
        </div>
        {error && <div className="px-3 pb-1 text-[11px] text-del">{error}</div>}
      </div>

      {!sel || !cp ? (
        <div className="px-6 py-8 text-center">
          <div className="text-[12px] text-muted">Follow a branch</div>
          <div className="mt-1 text-[11px] text-faint">
            Track a branch to mark it reviewed. When new commits land — from you, a teammate or an
            agent — they show up here with just the changes since your last look.
          </div>
        </div>
      ) : !st?.tip ? (
        <div className="py-8 text-center text-[12px] text-faint">
          {st ? `${sel} no longer exists` : "Loading…"}
        </div>
      ) : (
        <ComparisonBody
          repoId={repoId}
          base={cp.hash}
          head={st.tip}
          refreshKey={refreshKey}
          onToast={onToast}
          emptyLabel="Nothing new since your review"
          viewed={viewedPaths}
          onToggleViewed={toggleViewed}
          extra={(c) => (
            <div className="flex shrink-0 items-center gap-2 px-3 py-1.5 text-[11px] text-faint">
              <span className="min-w-0 truncate">
                Reviewed <span className="font-mono">{cp.hash.slice(0, 7)}</span> {ago(cp.at)}
                {st.rewritten && <span className="text-warn"> · history rewritten since</span>}
                {c.files.length > 0 && (
                  <>
                    {" "}
                    · {viewedPaths.size}/{c.files.length} viewed
                  </>
                )}
              </span>
              <span className="flex-1" />
              <button
                disabled={c.aheadTotal === 0 && !st.rewritten}
                onClick={() => {
                  mark(sel, st.tip!, true).then(
                    () => setViewed({ key: "", paths: new Set() }),
                    (e: unknown) => onToast(e instanceof Error ? e.message : String(e)),
                  );
                }}
                className="shrink-0 rounded bg-accent px-2 py-1 text-[11px] font-medium text-accent-fg hover:opacity-90 disabled:opacity-40"
              >
                Mark all reviewed
              </button>
            </div>
          )}
        />
      )}
    </div>
  );
}
