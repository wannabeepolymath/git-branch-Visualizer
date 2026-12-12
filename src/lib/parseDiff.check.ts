// Run: bun src/lib/parseDiff.check.ts (part of `bun run check`).
import { parseDiff } from "./parseDiff";
import { DIFF_TRUNCATED } from "./ipc";

const assert = (ok: boolean, msg: string) => {
  if (!ok) throw new Error(`parseDiff.check: ${msg}`);
};

const text = [
  "diff --git a/x.ts b/x.ts",
  "index 1..2 100644",
  "--- a/x.ts",
  "+++ b/x.ts",
  "@@ -10,3 +10,4 @@ fn",
  " keep",
  "-gone",
  "+new1",
  "+new2",
  " tail",
  "",
].join("\n");
const [h] = parseDiff(text);
assert(parseDiff(text).length === 1, "one hunk");
assert(h.head.startsWith("@@ -10,3"), "hunk head kept");
const nums = h.lines.map((l) => `${l.kind}${l.old}/${l.neu}`).join(" ");
assert(nums === " 10/10 -11/ +/11 +/12  12/13", `line numbers: ${nums}`);
assert(h.lines.length === 5, "trailing newline adds no line");

const bin = parseDiff("diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n");
assert(bin.length === 1 && bin[0].lines[0].kind === "meta", "binary note kept");
assert(parseDiff("").length === 0, "empty diff → no hunks");
const cut = parseDiff(`@@ -1 +1 @@\n-a\n+b\n${DIFF_TRUNCATED}`);
assert(cut[0].lines.at(-1)?.text === DIFF_TRUNCATED, "truncation marker kept");

// Merge conflict: `git diff` gives a combined diff (two prefix columns, new-side numbers only).
const cc = parseDiff(
  [
    "diff --cc f",
    "index bd86afe,3b10598..0000000",
    "--- a/f",
    "+++ b/f",
    "@@@ -1,2 -1,2 +1,6 @@@",
    "  a",
    "++<<<<<<< HEAD",
    " +theirs",
    "++=======",
    "+ ours",
    " -gone",
    "++>>>>>>> o",
    "",
  ].join("\n"),
);
assert(cc.length === 1 && cc[0].head.startsWith("@@@"), "combined hunk parsed");
const ccl = cc[0].lines.map((l) => `${l.kind}${l.old}/${l.neu}:${l.text}`).join(" | ");
assert(
  ccl ===
    " /1:a | +/2:<<<<<<< HEAD | +/3:theirs | +/4:======= | +/5:ours | -/:gone | +/6:>>>>>>> o",
  `combined lines: ${ccl}`,
);
const ud = parseDiff("* Unmerged path g\n");
assert(ud[0]?.lines[0]?.text === "* Unmerged path g", "unmerged-path note kept");
console.log("parseDiff.check: all assertions passed");
