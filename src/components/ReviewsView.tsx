import { useCallback, useEffect, useState } from "react";
import { reviewStates, type BranchInfo, type ReviewState } from "../lib/ipc";
import { relTime } from "../lib/relTime";
import { ComparisonBody, plural } from "./CompareView";
import { IconButton } from "./Header";
import { Icon } from "./Icon";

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

  /** Start tracking `branch` at its current tip (no-op if already tracked). */
  const track = useCallback(
    async (branch: string) => {
      if (!repoId) return;
      const rid = repoId;
      const [st] = await reviewStates(rid, [[branch, branch]]);
      if (!st?.tip) throw new Error(`No branch named '${branch}'`);
      const tip = st.tip;
      // Never reset an existing checkpoint (that would drop its unreviewed commits).
      update(rid, (c) => (c[branch] ? c : { ...c, [branch]: { hash: tip, at: Date.now() } }));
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
  const [detailOpen, setDetailOpen] = useState(false);
  // Narrow layout: only show the detail while there's something in it, so
  // switching to a project with nothing tracked can't strand the user there.
  const showDetail = detailOpen && !!sel;
  // Viewed files belong to one review pass: keyed by branch + checkpoint + tip.
  const [viewed, setViewed] = useState<{ key: string; paths: Set<string> }>({
    key: "",
    paths: new Set(),
  });

  useEffect(() => {
    setError(null);
    setDetailOpen(false);
  }, [repoId]);

  const startTracking = (b: string) => {
    const name = b.trim();
    if (!name) return;
    setError(null);
    if (checkpoints[name]) {
      // Re-tracking would reset its checkpoint to the tip, dropping what's unreviewed.
      setDraft("");
      setSelected(name);
      onToast(`Already tracking ${name}`);
      return;
    }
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

  const tone = (b: string) => {
    const s = states[b];
    if (!s) return "meta";
    if (!s.tip) return "red";
    if (s.rewritten) return "orange";
    return s.new > 0 ? "sky" : "green";
  };
  const badge = (b: string) => {
    const s = states[b];
    if (!s) return <span className="meta">…</span>;
    if (!s.tip) return <span className="chip red">gone</span>;
    if (s.rewritten) return <span className="chip orange">rewritten</span>;
    return s.new > 0 ? (
      <span className="chip sky">{s.new} new</span>
    ) : (
      <Icon name="check" size={13} />
    );
  };

  return (
    <div className={`splitview grow reviewwrap ${showDetail ? "detail-open" : ""}`}>
      <aside className="side reviewSide">
        <div className="bar">
          <h2>Tracked branches</h2>
        </div>
        <div className="scroll">
          {tracked.length === 0 && (
            <div className="blank">
              <Icon name="reviews" size={26} />
              <h2>Follow a branch</h2>
              <p>
                Track a branch to mark it reviewed. When new commits land — from you, a teammate or
                an agent — they show up here with just the changes since your last look.
              </p>
            </div>
          )}
          {tracked.map((b) => (
            <button
              key={b}
              className={`reviewrow ${b === sel ? "selected" : ""}`}
              onClick={() => {
                setSelected(b);
                setDetailOpen(true);
              }}
            >
              <span className={tone(b)}>
                <Icon name="reviews" size={16} />
              </span>
              <span className="stack grow">
                <span className="space">
                  <strong className="ellipsis">{b}</strong>
                  {badge(b)}
                </span>
                <span className="meta ellipsis">
                  Reviewed {checkpoints[b].hash.slice(0, 7)} · {ago(checkpoints[b].at)}
                </span>
              </span>
            </button>
          ))}
        </div>
        <div className="sidecta stack" style={{ gap: 6, padding: "10px 12px" }}>
          <div className="row" style={{ gap: 6 }}>
            <label className="ctrl grow">
              <Icon name="branch" size={14} />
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
              />
            </label>
            <button
              className="btn bordered"
              disabled={!draft.trim()}
              onClick={() => startTracking(draft)}
            >
              Track
            </button>
          </div>
          {suggest && !checkpoints[suggest] && !draft && (
            <button
              className="btn tight ellipsis sky"
              style={{ alignSelf: "flex-start" }}
              title={`Track ${suggest}`}
              onClick={() => startTracking(suggest)}
            >
              <Icon name="plus" size={13} />
              Track {suggest}
            </button>
          )}
          {error && <p className="red hint break-words">{error}</p>}
          <datalist id="bv-review-refs">
            {branches.map((b) => (
              <option key={b.name} value={b.name} />
            ))}
          </datalist>
        </div>
      </aside>

      <article className="grow stack reviewDetail">
        {!sel || !cp ? (
          <div className="blank grow">
            <Icon name="reviews" size={26} />
            <h2>Nothing tracked yet</h2>
            <p>Pick a branch on the left to follow what lands on it.</p>
          </div>
        ) : (
          <>
            <div className="bar rule">
              <IconButton
                icon="back"
                label="Back to tracked branches"
                className="only-small"
                onClick={() => setDetailOpen(false)}
              />
              <Icon name="branch" size={16} />
              <h2 className="ellipsis">{sel}</h2>
              {st?.tip && (
                <button
                  className="btn primary"
                  disabled={st.new === 0 && !st.rewritten}
                  title={`Move the checkpoint to ${sel}'s tip`}
                  onClick={() => {
                    mark(sel, st.tip!, true).then(
                      () => setViewed({ key: "", paths: new Set() }),
                      (e: unknown) => onToast(e instanceof Error ? e.message : String(e)),
                    );
                  }}
                >
                  <Icon name="check" size={14} />
                  <span className="not-small">Mark all reviewed</span>
                </button>
              )}
              <IconButton
                icon="x"
                label={`Stop tracking ${sel}`}
                onClick={() => {
                  clear(sel);
                  setDetailOpen(false);
                }}
              />
            </div>
            {!st?.tip ? (
              <div className="blank grow">
                <Icon name="warn" size={26} />
                <h2>{st ? `${sel} no longer exists` : "Loading…"}</h2>
              </div>
            ) : (
              <>
                <div style={{ padding: "0 var(--pad)" }}>
                  <div className="space since" style={{ marginTop: 14 }}>
                    <h2>Since last review</h2>
                    {st.new > 0 ? (
                      <span className="chip sky">{plural(st.new, "new commit")}</span>
                    ) : (
                      <span className="meta">Up to date</span>
                    )}
                  </div>
                  <div className="meta row checkpoint">
                    <Icon name="pinmark" size={14} />
                    Checkpoint <code className="mono">{cp.hash.slice(0, 7)}</code> · {ago(cp.at)}
                    {st.rewritten && <span className="orange">· history rewritten since</span>}
                  </div>
                </div>
                <ComparisonBody
                  repoId={repoId}
                  base={cp.hash}
                  head={st.tip}
                  refreshKey={refreshKey}
                  onToast={onToast}
                  emptyLabel="Nothing new since your review"
                  viewed={viewedPaths}
                  onToggleViewed={toggleViewed}
                />
              </>
            )}
          </>
        )}
      </article>
    </div>
  );
}
