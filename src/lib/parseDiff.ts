import { DIFF_TRUNCATED } from "./ipc";

export type DiffLine = {
  kind: " " | "+" | "-" | "meta";
  text: string;
  old: number | "";
  neu: number | "";
};
export type Hunk = { head: string; lines: DiffLine[] };

/**
 * Unified diff (one file) → hunks with old/new line numbers. Lines before the
 * first hunk are file headers (diff/index/---/+++) and are dropped, except notes
 * like "Binary files … differ" and the backend's truncation marker. A merge
 * conflict's combined diff ("@@@ … @@@", one prefix column per parent) is read
 * with new-side numbers only: "-" in any column = removed, else "+" = added.
 */
export function parseDiff(text: string): Hunk[] {
  const hunks: Hunk[] = [];
  let cur: Hunk | null = null;
  let old = 0;
  let neu = 0;
  let cols = 1; // prefix columns: 1 for a plain diff, parents for a combined one
  const meta = (ln: string) => {
    if (!cur) hunks.push((cur = { head: "", lines: [] }));
    cur.lines.push({ kind: "meta", text: ln, old: "", neu: "" });
  };
  for (const ln of text.split("\n")) {
    const m = /^(@@@?) -(\d+)(?:,\d+)? (?:-\d+(?:,\d+)? )?\+(\d+)(?:,\d+)? \1/.exec(ln);
    if (m) {
      cols = m[1].length - 1;
      old = Number(m[2]);
      neu = Number(m[3]);
      hunks.push((cur = { head: ln, lines: [] }));
    } else if (ln === DIFF_TRUNCATED) meta(ln);
    else if (!cur) {
      if (/^(Binary |new file|deleted file|rename |\* Unmerged path )/.test(ln)) {
        meta(ln);
        cur = null; // still in the headers
      }
    } else if (ln.startsWith("\\")) cur.lines.push({ kind: "meta", text: ln, old: "", neu: "" });
    else if (ln !== "") {
      const p = ln.slice(0, cols);
      const kind = p.includes("-") ? "-" : p.includes("+") ? "+" : " ";
      cur.lines.push({
        kind,
        text: ln.slice(cols),
        old: cols === 1 && kind !== "+" ? old++ : "",
        neu: kind !== "-" ? neu++ : "",
      });
    }
  }
  return hunks;
}
