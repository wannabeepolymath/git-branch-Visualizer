import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  compareRefs,
  diffRangeFile,
  type BranchInfo,
  type CommitInfo,
  type Comparison,
} from "../lib/ipc";
import { relTime } from "../lib/relTime";
import { DiffView, FileRow } from "./diff";

const ROW_PAGE = 300;

/** Sensible base for a repo: main, then master, then the first local branch. */
export function defaultBase(branches: BranchInfo[]): string {
  const local = branches.filter((b) => !b.isRemote).map((b) => b.name);
  return local.find((n) => n === "main") ?? local.find((n) => n === "master") ?? local[0] ?? "HEAD";
}

function CommitRow({ c, onCopy }: { c: CommitInfo; onCopy: (hash: string) => void }) {
  return (
    <div className="flex h-6 items-center gap-2 text-[12px]">
      <span className="min-w-0 flex-1 truncate" title={c.subject}>
        {c.subject}
      </span>
      <button
        title="Copy full hash"
        onClick={() => onCopy(c.hash)}
        className="shrink-0 rounded-sm font-mono text-[10px] text-faint hover:bg-hover hover:text-fg"
      >
        {c.hash.slice(0, 7)}
      </button>
      <span className="w-[26px] shrink-0 text-right text-[10px] text-faint tabular-nums">
        {relTime(c.timestamp)}
      </span>
    </div>
  );
}

/**
 * What `head` adds on top of `base`: summary, changed files (each expandable to
 * its diff) and the commits on either side. Shared by Compare and Reviews.
 * `extra` renders under the summary line (Reviews puts its actions there).
 */
export function ComparisonBody({
  repoId,
  base,
  head,
  refreshKey,
  onToast,
  extra,
  emptyLabel = "No differences",
  viewed,
  onToggleViewed,
}: {
  repoId: string;
  base: string;
  head: string;
  refreshKey: number;
  onToast: (msg: string) => void;
  extra?: (c: Comparison) => ReactNode;
  emptyLabel?: string;
  /** Paths ticked as viewed (Reviews); omit to hide the checkboxes. */
  viewed?: Set<string>;
  onToggleViewed?: (path: string) => void;
}) {
  const [data, setData] = useState<{ key: string; c: Comparison } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"files" | "commits">("files");
  const [openDiff, setOpenDiff] = useState<string | null>(null);
  const [diffText, setDiffText] = useState<string | null>(null);
  const [rowCap, setRowCap] = useState(ROW_PAGE);
  const key = `${repoId}\n${base}\n${head}`;
  const keyRef = useRef(key);
  keyRef.current = key;
  const openRef = useRef<string | null>(null);
  openRef.current = openDiff ? `${key}\n${openDiff}` : null;

  useEffect(() => {
    setOpenDiff(null);
    setDiffText(null);
    setRowCap(ROW_PAGE);
    setError(null);
  }, [key]);

  useEffect(() => {
    if (!base || !head) return;
    let live = true;
    compareRefs(repoId, base, head)
      .then((c) => {
        if (live) {
          setData({ key, c });
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [key, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleDiff = (path: string) => {
    if (openDiff === path) {
      setOpenDiff(null);
      setDiffText(null);
      return;
    }
    setOpenDiff(path);
    setDiffText(null);
    const want = `${key}\n${path}`;
    diffRangeFile(repoId, base, head, path)
      .then((t) => {
        if (openRef.current === want) setDiffText(t);
      })
      .catch((e: unknown) => onToast(String(e)));
  };

  const copy = (hash: string) => {
    void navigator.clipboard.writeText(hash);
    onToast("Hash copied");
  };

  if (error) {
    return (
      <div className="m-3 rounded border border-del/30 bg-del/10 px-2 py-1.5 text-[11px] break-words whitespace-pre-wrap text-del">
        {error}
      </div>
    );
  }
  const c = data?.key === key ? data.c : null;
  if (!c) return <div className="py-6 text-center text-[12px] text-faint">Comparing…</div>;

  const adds = c.files.reduce((n, f) => n + (f.additions ?? 0), 0);
  const dels = c.files.reduce((n, f) => n + (f.deletions ?? 0), 0);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const tabBtn = (id: "files" | "commits", label: string, n: number) => (
    <button
      onClick={() => setTab(id)}
      className={`-mb-px flex items-center gap-1 border-b-2 text-[11px] font-medium ${
        tab === id ? "border-accent text-fg" : "border-transparent text-faint hover:text-muted"
      }`}
    >
      {label}
      <span className="text-faint tabular-nums">{n}</span>
    </button>
  );
  const capped = (total: number, shown: number) =>
    total > shown && (
      <div className="py-1 text-[10px] text-faint">
        Showing the newest {shown} of {total}
      </div>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-3 pt-2 text-[11px] text-muted">
        <span className="text-fg">{plural(c.aheadTotal, "commit")}</span> ahead
        <span className="mx-1 text-faint">·</span>
        {c.behindTotal} behind
        <span className="mx-1 text-faint">·</span>
        {plural(c.files.length, "file")}
        {c.files.length > 0 && (
          <>
            <span className="ml-1.5 text-add">+{adds}</span>
            <span className="ml-1 text-del">−{dels}</span>
          </>
        )}
      </div>
      {extra?.(c)}
      <div className="flex h-7 shrink-0 items-stretch gap-3 border-b border-edge px-3">
        {tabBtn("files", "Files", c.files.length)}
        {tabBtn("commits", "Commits", c.aheadTotal + c.behindTotal)}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-1.5">
        {tab === "files" ? (
          c.files.length === 0 ? (
            <div className="py-6 text-center text-[12px] text-faint">
              {c.aheadTotal === 0 ? emptyLabel : "No file changes"}
            </div>
          ) : (
            <>
              {c.files.slice(0, rowCap).map((f) => (
                <div key={f.path}>
                  <FileRow
                    f={f}
                    onToggleDiff={() => toggleDiff(f.path)}
                    actionsVisible
                    actions={
                      <>
                        {viewed && (
                          <input
                            type="checkbox"
                            title="Viewed"
                            aria-label={`Viewed ${f.path}`}
                            checked={viewed.has(f.path)}
                            onChange={() => onToggleViewed?.(f.path)}
                            className="size-3 accent-[var(--accent)]"
                          />
                        )}
                        <span className="font-mono text-[10px] tabular-nums">
                          {f.additions === null ? (
                            <span className="text-faint">bin</span>
                          ) : (
                            <>
                              <span className="text-add">+{f.additions}</span>{" "}
                              <span className="text-del">−{f.deletions}</span>
                            </>
                          )}
                        </span>
                      </>
                    }
                  />
                  {openDiff === f.path && <DiffView text={diffText} />}
                </div>
              ))}
              {c.files.length > rowCap && (
                <button
                  className="py-0.5 text-[10px] text-faint hover:text-fg"
                  onClick={() => setRowCap((n) => n + ROW_PAGE)}
                >
                  Show more ({c.files.length - rowCap} hidden)
                </button>
              )}
            </>
          )
        ) : c.aheadTotal + c.behindTotal === 0 ? (
          <div className="py-6 text-center text-[12px] text-faint">{emptyLabel}</div>
        ) : (
          <>
            {c.aheadTotal > 0 && (
              <>
                <div className="mt-1 mb-0.5 text-[10px] font-semibold tracking-wide text-faint uppercase">
                  Only on {head}
                </div>
                {c.ahead.map((x) => (
                  <CommitRow key={x.hash} c={x} onCopy={copy} />
                ))}
                {capped(c.aheadTotal, c.ahead.length)}
              </>
            )}
            {c.behindTotal > 0 && (
              <>
                <div className="mt-3 mb-0.5 text-[10px] font-semibold tracking-wide text-faint uppercase">
                  Only on {base}
                </div>
                {c.behind.map((x) => (
                  <CommitRow key={x.hash} c={x} onCopy={copy} />
                ))}
                {capped(c.behindTotal, c.behind.length)}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Editable ref field: suggestions from the branch list, applied on Enter or blur. */
function RefInput({
  value,
  label,
  onCommit,
}: {
  value: string;
  label: string;
  onCommit: (v: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const apply = () => {
    const v = draft.trim();
    if (v && v !== value) onCommit(v);
    else setDraft(value);
  };
  return (
    <input
      value={draft}
      list="bv-refs"
      aria-label={label}
      title={label}
      spellCheck={false}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={apply}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setDraft(value);
          e.currentTarget.blur();
        }
      }}
      className="h-6 min-w-0 flex-1 rounded border border-edge bg-surface px-1.5 font-mono text-[11px] text-fg outline-none focus:border-accent"
    />
  );
}

/**
 * The Compare tab: pick a base and a head (any branch, tag or commit), then see
 * what a pull request from head into base would contain.
 */
export function CompareView({
  repoId,
  branches,
  base,
  head,
  onChange,
  refreshKey,
  onToast,
}: {
  repoId: string;
  branches: BranchInfo[];
  base: string;
  head: string;
  onChange: (base: string, head: string) => void;
  refreshKey: number;
  onToast: (msg: string) => void;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-edge px-3">
        <RefInput value={base} label="Base (merge into)" onCommit={(v) => onChange(v, head)} />
        <span className="shrink-0 text-[12px] text-faint" title="head merges into base">
          ←
        </span>
        <RefInput value={head} label="Head (compare)" onCommit={(v) => onChange(base, v)} />
        <button
          title="Swap base and head"
          aria-label="Swap base and head"
          onClick={() => onChange(head, base)}
          className="shrink-0 rounded px-1.5 text-[12px] text-faint hover:bg-hover hover:text-fg"
        >
          ⇄
        </button>
        <datalist id="bv-refs">
          {branches.map((b) => (
            <option key={b.name} value={b.name} />
          ))}
        </datalist>
      </div>
      {base === head ? (
        <div className="py-6 text-center text-[12px] text-faint">Pick two different refs</div>
      ) : (
        <ComparisonBody
          repoId={repoId}
          base={base}
          head={head}
          refreshKey={refreshKey}
          onToast={onToast}
          emptyLabel={`${head} has nothing that ${base} lacks`}
        />
      )}
    </div>
  );
}
