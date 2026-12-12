import { cached, remember } from "../lib/cache";
import { useEffect, useState, type ReactNode } from "react";
import {
  compareRefs,
  diffRangeFile,
  type BranchInfo,
  type CommitInfo,
  type Comparison,
} from "../lib/ipc";
import { relTime } from "../lib/relTime";
import { DiffView, FileRow, Stat, statusColor } from "./diff";
import { Icon } from "./Icon";

const ROW_PAGE = 300;

/** Sensible base for a repo: main, then master, then the first local branch. */
export function defaultBase(branches: BranchInfo[]): string {
  const local = branches.filter((b) => !b.isRemote).map((b) => b.name);
  return local.find((n) => n === "main") ?? local.find((n) => n === "master") ?? local[0] ?? "HEAD";
}

export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function LogRow({ c, onCopy }: { c: CommitInfo; onCopy: (hash: string) => void }) {
  return (
    <button
      className="logrow"
      title={`${c.subject}\nClick to copy the hash`}
      onClick={() => onCopy(c.hash)}
    >
      <Icon name="commit" size={16} className="meta" />
      <span className="grow ellipsis">
        {c.subject}
        <span className="meta block">{relTime(c.timestamp)} ago</span>
      </span>
      <code className="meta not-small">{c.hash.slice(0, 7)}</code>
      <Icon name="copy" size={14} className="meta" />
    </button>
  );
}

/** A square "viewed" checkbox (Reviews). With a label it's the diff header's version. */
function ViewBox({
  on,
  path,
  label,
  onToggle,
}: {
  on: boolean;
  path: string;
  label?: string;
  onToggle: () => void;
}) {
  return (
    <button
      role="checkbox"
      aria-checked={on}
      title={`Viewed · ${path}`}
      className={`viewbox ${label ? "btn bordered" : ""}`}
      onClick={onToggle}
    >
      <i className="box">
        <Icon name="check" size={11} />
      </i>
      {label}
    </button>
  );
}

/**
 * What `head` adds on top of `base`: changed files beside the selected file's diff,
 * and the commits on either side. Shared by Compare and Reviews. `extra` renders
 * above the tabs (Reviews puts its actions there).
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
  const [data, setData] = useState<{ key: string; c: Comparison } | null>(() => {
    const k = `${repoId}\n${base}\n${head}`;
    const c = cached<Comparison>(`compare:${k}`);
    return c ? { key: k, c } : null;
  });
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"files" | "commits">("files");
  const [sel, setSel] = useState(0);
  const [detailOpen, setDetailOpen] = useState(false);
  // `error`: the last fetch failed — shown alone if there's no text yet, else as a
  // "may be out of date" note above the text from the previous fetch.
  const [diff, setDiff] = useState<{ key: string; text: string | null; error?: string } | null>(
    null,
  );
  const [rowCap, setRowCap] = useState(ROW_PAGE);
  const key = `${repoId}\n${base}\n${head}`;

  useEffect(() => {
    setSel(0);
    setDetailOpen(false);
    setRowCap(ROW_PAGE);
    setError(null);
  }, [key]);

  useEffect(() => {
    if (!base || !head) return;
    let live = true;
    compareRefs(repoId, base, head)
      .then((c) => {
        remember(`compare:${key}`, c);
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

  const c = data?.key === key ? data.c : (cached<Comparison>(`compare:${key}`) ?? null);
  const files = c?.files ?? [];
  const idx = Math.min(sel, Math.max(files.length - 1, 0));
  const f = files[idx];
  const diffKey = f ? `${key}\n${f.path}` : null;
  const d = diff?.key === diffKey ? diff : null;

  // The selected file's diff, refetched on refresh (the refs may have moved).
  useEffect(() => {
    if (!f || !diffKey) return;
    let live = true;
    setDiff((d) => (d?.key === diffKey ? d : { key: diffKey, text: null }));
    diffRangeFile(repoId, base, head, f.path)
      .then((text) => {
        if (live) setDiff({ key: diffKey, text });
      })
      .catch((e: unknown) => {
        if (live)
          setDiff((prev) => ({
            key: diffKey,
            text: prev?.key === diffKey ? prev.text : null,
            error: String(e),
          }));
      });
    return () => {
      live = false;
    };
  }, [diffKey, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Escape returns the popover from a diff to the file list.
  useEffect(() => {
    if (!detailOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDetailOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detailOpen]);

  const copy = (text: string, ok: string) =>
    void navigator.clipboard.writeText(text).then(
      () => onToast(ok),
      (e: unknown) => onToast(`Couldn't copy: ${String(e)}`),
    );

  if (error) {
    return (
      <div className="opbanner" role="alert">
        <p className="red break-words whitespace-pre-wrap select-text">{error}</p>
      </div>
    );
  }
  if (!c) return <div className="blank grow">Comparing…</div>;

  const adds = files.reduce((n, x) => n + (x.additions ?? 0), 0);
  const dels = files.reduce((n, x) => n + (x.deletions ?? 0), 0);
  const seen = viewed ? files.filter((x) => viewed.has(x.path)).length : 0;
  const todo = viewed ? files.findIndex((x) => !viewed.has(x.path)) : -1;
  const open = (i: number) => {
    setSel(i);
    setDetailOpen(true);
  };
  const capped = (total: number, shown: number) =>
    total > shown && (
      <p className="hint" style={{ padding: "8px 6px" }}>
        Showing the newest {shown} of {total}
      </p>
    );

  return (
    <div className={`stack grow ${detailOpen ? "detail-open" : ""}`}>
      {extra?.(c)}
      <div className="tabs tabline">
        {(["files", "commits"] as const).map((t) => (
          <button
            key={t}
            className="route"
            aria-current={tab === t ? "page" : undefined}
            onClick={() => {
              setTab(t);
              setDetailOpen(false);
            }}
          >
            {t === "files" ? "Files" : "Commits"}
            <span className="count">
              {t === "files" ? files.length : c.aheadTotal + c.behindTotal}
            </span>
          </button>
        ))}
        <div className="grow" />
        {c.behindTotal > 0 && (
          <span
            className="meta not-small"
            title={`${base} has ${plural(c.behindTotal, "commit")} that ${head} lacks`}
          >
            {c.behindTotal} behind
          </span>
        )}
        {files.length > 0 && <Stat add={adds} del={dels} />}
      </div>
      {tab === "commits" ? (
        c.aheadTotal + c.behindTotal === 0 ? (
          <div className="blank grow">
            <Icon name="compare" size={26} />
            <h2>No new commits</h2>
            <p>{emptyLabel}</p>
          </div>
        ) : (
          <div className="scroll loglist">
            {c.aheadTotal > 0 && (
              <>
                <h3 className="meta" style={{ padding: "12px 6px 2px" }}>
                  Only on {head}
                </h3>
                {c.ahead.map((x) => (
                  <LogRow key={x.hash} c={x} onCopy={(h) => copy(h, "Hash copied")} />
                ))}
                {capped(c.aheadTotal, c.ahead.length)}
              </>
            )}
            {c.behindTotal > 0 && (
              <>
                <h3 className="meta" style={{ padding: "16px 6px 2px" }}>
                  Only on {base}
                </h3>
                {c.behind.map((x) => (
                  <LogRow key={x.hash} c={x} onCopy={(h) => copy(h, "Hash copied")} />
                ))}
                {capped(c.behindTotal, c.behind.length)}
              </>
            )}
          </div>
        )
      ) : files.length === 0 ? (
        <div className="blank grow">
          <Icon name="compare" size={26} />
          <h2>{c.aheadTotal === 0 ? "No new commits" : "No file changes"}</h2>
          <p>{c.aheadTotal === 0 ? emptyLabel : `${head}'s commits change no files.`}</p>
        </div>
      ) : (
        <div className="splitview grow">
          <aside className="side fileside">
            <div className="bar slim">
              <h3 className="grow">Changed files</h3>
              {viewed && (
                <span className="meta">
                  {seen}/{files.length} viewed
                </span>
              )}
            </div>
            <div className="scroll padlist">
              {files.slice(0, rowCap).map((x, i) => (
                <FileRow
                  key={x.path}
                  f={x}
                  selected={i === idx}
                  stat={<Stat add={x.additions} del={x.deletions} />}
                  onToggleDiff={() => open(i)}
                  actionsVisible
                  actions={
                    viewed && (
                      <ViewBox
                        on={viewed.has(x.path)}
                        path={x.path}
                        onToggle={() => onToggleViewed?.(x.path)}
                      />
                    )
                  }
                />
              ))}
              {files.length > rowCap && (
                <button className="btn tight" onClick={() => setRowCap((n) => n + ROW_PAGE)}>
                  Show more ({files.length - rowCap} hidden)
                </button>
              )}
            </div>
            <div className="row pad topline sidecta">
              {!viewed ? (
                <span className="grow meta ellipsis">
                  {base}...{head}
                </span>
              ) : todo < 0 ? (
                <span className="grow row meta">
                  <Icon name="check" size={14} />
                  All files viewed
                </span>
              ) : (
                <button className="btn primary grow" onClick={() => open(todo)}>
                  <Icon name="eye" size={14} />
                  {seen ? "Next unviewed file" : "Review files"}
                </button>
              )}
              <button
                className="ib bordered"
                title={`Copy comparison · ${base}...${head}`}
                onClick={() => copy(`${base}...${head}`, "Comparison copied")}
              >
                <Icon name="copy" size={16} />
              </button>
            </div>
          </aside>
          {f && (
            <section className="stack grow diff" data-sub="diff">
              <div className="bar filebar">
                <button
                  className="ib sm only-small"
                  title="Show files"
                  onClick={() => setDetailOpen(false)}
                >
                  <Icon name="back" size={15} />
                </button>
                <span className={`fstatus ${statusColor(f.status)}`}>{f.status.charAt(0)}</span>
                <strong className="ellipsis grow" title={f.path}>
                  {f.path}
                </strong>
                <Stat add={f.additions} del={f.deletions} />
                {viewed && (
                  <ViewBox
                    on={viewed.has(f.path)}
                    path={f.path}
                    label="Viewed"
                    onToggle={() => onToggleViewed?.(f.path)}
                  />
                )}
              </div>
              <div className="scroll diffscroll">
                {d?.error && d.text === null ? (
                  <p className="red break-words select-text" style={{ padding: 14 }}>
                    {d.error}
                  </p>
                ) : (
                  <>
                    {d?.error && (
                      <p className="hint orange" style={{ padding: "6px 14px" }} title={d.error}>
                        Couldn't refresh this diff; it may be out of date.
                      </p>
                    )}
                    <DiffView text={d?.text ?? null} />
                  </>
                )}
              </div>
              <div className="bar slim topline">
                <button
                  className="ib sm"
                  title="Previous file"
                  onClick={() => setSel((idx || files.length) - 1)}
                >
                  <Icon name="left" size={15} />
                </button>
                <span className="meta">
                  {idx + 1} of {files.length}
                </span>
                <button
                  className="ib sm"
                  title="Next file"
                  onClick={() => setSel((idx + 1) % files.length)}
                >
                  <Icon name="right" size={15} />
                </button>
                <div className="grow" />
                {viewed && (
                  <span className="meta">
                    {seen}/{files.length} viewed
                  </span>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

/** Editable ref field: suggestions from the branch list, applied on Enter or blur. */
function RefInput({
  value,
  hint,
  label,
  onCommit,
}: {
  value: string;
  hint: string;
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
    <label className="ctrl endpoint" title={`${label} · ${value}`}>
      <Icon name="branch" size={14} />
      <span className="hint">{hint}</span>
      <input
        value={draft}
        list="bv-refs"
        aria-label={label}
        spellCheck={false}
        size={Math.max(4, Math.min(draft.length, 28))}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={apply}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft(value);
            e.currentTarget.blur();
          }
        }}
      />
    </label>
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
    <div className="stack grow comparewrap">
      <div className="bar comparehead">
        <h1 className="not-small">Compare</h1>
        <RefInput
          value={base}
          hint="base"
          label="Base (merge into)"
          onCommit={(v) => onChange(v, head)}
        />
        <span className="dir" title="head merges into base">
          <Icon name="back" size={14} />
        </span>
        <RefInput
          value={head}
          hint="head"
          label="Head (compare)"
          onCommit={(v) => onChange(base, v)}
        />
        <button
          className="btn tight swapbtn"
          title="Swap base and head"
          onClick={() => onChange(head, base)}
        >
          <Icon name="swap" size={14} />
          <span className="not-small">Swap</span>
        </button>
        <datalist id="bv-refs">
          {branches.map((b) => (
            <option key={b.name} value={b.name} />
          ))}
        </datalist>
      </div>
      {base === head ? (
        <div className="blank grow">
          <Icon name="compare" size={26} />
          <h2>Pick two different refs</h2>
          <p>Choose a base and a head to see what the head adds.</p>
        </div>
      ) : (
        <ComparisonBody
          repoId={repoId}
          base={base}
          head={head}
          refreshKey={refreshKey}
          onToast={onToast}
          emptyLabel={`${head} has nothing that ${base} lacks.`}
        />
      )}
    </div>
  );
}
