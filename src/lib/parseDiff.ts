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
 * like "Binary files … differ" and the backend's truncation marker.
 */
export function parseDiff(text: string): Hunk[] {
  const hunks: Hunk[] = [];
  let cur: Hunk | null = null;
  let old = 0;
  let neu = 0;
  const meta = (ln: string) => {
    if (!cur) hunks.push((cur = { head: "", lines: [] }));
    cur.lines.push({ kind: "meta", text: ln, old: "", neu: "" });
  };
  for (const ln of text.split("\n")) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(ln);
    if (m) {
      old = Number(m[1]);
      neu = Number(m[2]);
      hunks.push((cur = { head: ln, lines: [] }));
    } else if (ln === DIFF_TRUNCATED) meta(ln);
    else if (!cur) {
      if (/^(Binary |new file|deleted file|rename )/.test(ln)) {
        meta(ln);
        cur = null; // still in the headers
      }
    } else if (ln.startsWith("+"))
      cur.lines.push({ kind: "+", text: ln.slice(1), old: "", neu: neu++ });
    else if (ln.startsWith("-"))
      cur.lines.push({ kind: "-", text: ln.slice(1), old: old++, neu: "" });
    else if (ln.startsWith("\\")) cur.lines.push({ kind: "meta", text: ln, old: "", neu: "" });
    else if (ln !== "") cur.lines.push({ kind: " ", text: ln.slice(1), old: old++, neu: neu++ });
  }
  return hunks;
}
