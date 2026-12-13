// The hero preview: History, Changes, Compare and Worktrees from the app, drawn
// from sample data shaped like src/dev/mockBackend.ts. Plain DOM, no libraries.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const LANES = ["sky", "mint", "rose", "apricot"];

// [hash, parents, subject, age, refs, files "S path +add -del"], newest first.
const LOG = [
  ["93f71ac", ["c31b8e2"], "Restore checkpoints per worktree", "4m", ["feat/reviews"], ["M src/lib/review.ts 7 3", "A src/lib/review.test.ts 8 0", "M src/App.tsx 4 2"]],
  ["c31b8e2", ["ae40f78"], "Highlight commits since last review", "18m", [], ["M src/components/CommitGraph.tsx 14 4", "M src/workspace.css 6 0"]],
  ["8ab219e", ["8a84188"], "Preserve scroll when reordering projects", "32m", ["fix/rail-scroll"], ["M src/components/Header.tsx 9 3"]],
  ["ae40f78", ["dd9ad38"], "Add the review panel to history", "47m", ["origin/feat/reviews"], ["A src/components/ReviewsView.tsx 96 0", "M src/App.tsx 12 1"]],
  ["4e99734", ["7eab97d"], "Release Branch Visualizer 1.4.0", "1h", ["main", "v1.4.0"], ["M package.json 1 1", "M src-tauri/tauri.conf.json 1 1"]],
  ["74b6c55", ["d85e6ad"], "Follow renames in file history", "2h", ["feat/file-history"], ["M src-tauri/src/git.rs 18 5"]],
  ["8a84188", ["7eab97d"], "Pin and reorder projects in the rail", "3h", [], ["M src/components/Header.tsx 41 8", "M src/lib/ipc.ts 6 0"]],
  ["dd9ad38", ["7eab97d"], "Save branch review checkpoints", "4h", [], ["A src/lib/review.ts 52 0"]],
  ["7eab97d", ["613ea21"], "Add the project rail to the top bar", "5h", [], ["M src/components/Header.tsx 64 22"]],
  ["d85e6ad", ["613ea21"], "Show files touched by a commit", "6h", [], ["M src-tauri/src/commands.rs 21 0", "M src/lib/ipc.ts 9 0"]],
  ["613ea21", ["5b7d2e0", "1f0c9aa"], "Merge branch 'fix/watch-events'", "1d", [], ["M src-tauri/src/watcher.rs 11 3"]],
  ["1f0c9aa", ["5b7d2e0"], "Ignore lock files in the watcher", "1d", ["fix/watch-events"], ["M src-tauri/src/watcher.rs 11 3"]],
  ["5b7d2e0", ["0c1d2e3"], "Hide filtered rows in the graph", "2d", [], ["M src/components/CommitGraph.tsx 17 9"]],
  ["0c1d2e3", [], "Initial commit", "1w", [], ["A README.md 40 0", "A src/App.tsx 120 0"]],
];
const BODY = {
  "93f71ac": "Keep reviews separate when two worktrees share a branch name, and return to the last reviewed commit on switch.",
  "613ea21": "Watcher no longer refreshes on git's own .lock files.",
};

// Lane layout, the same idea as src/lib/graph.ts: each lane waits for a hash; a
// commit takes the lane waiting for it, and its parents take over from there.
let lanes = [];
const ROWS = LOG.map(([hash, parents]) => {
  const top = lanes;
  let col = top.indexOf(hash);
  if (col < 0) col = top.includes(null) ? top.indexOf(null) : top.length;
  const bot = top.map((h) => (h === hash ? null : h));
  bot[col] = parents[0] ?? null;
  for (const p of parents.slice(1)) if (!bot.includes(p)) bot[bot.includes(null) ? bot.indexOf(null) : bot.length] = p;
  while (bot.length && bot.at(-1) == null) bot.pop();
  lanes = bot;
  return { hash, parents, col, top, bot };
});
const WIDTH = 10 + Math.max(...ROWS.map((r) => Math.max(r.top.length, r.bot.length, r.col + 1))) * 12;
const X = (l) => 9 + l * 12;
const curve = (a, y1, b, y2) => `M${X(a)} ${y1}C${X(a)} ${(y1 + y2) / 2} ${X(b)} ${(y1 + y2) / 2} ${X(b)} ${y2}`;

function rail({ hash, parents, col, top, bot }, i) {
  const edges = [];
  top.forEach((h, j) => h && edges.push([j, h === hash ? curve(j, 0, col, 14) : `M${X(j)} 0V28`]));
  parents.forEach((p, n) => { const k = n ? bot.indexOf(p) : col; edges.push([k, curve(col, 14, k, 28)]); });
  const lane = LANES[col % 4];
  return `<svg class="rail" width="${WIDTH}" height="28" viewBox="0 0 ${WIDTH} 28" aria-hidden="true" style="--i:${i}">${edges
    .map(([l, d]) => `<path class="${LANES[l % 4]}" d="${d}"/>`).join("")}<circle class="${lane}${parents.length > 1 ? " hollow" : ""}" cx="${X(col)}" cy="14" r="3.6"/></svg>`;
}

const chip = (r) =>
  /^v\d/.test(r) ? `<span class="chip tag">${r}</span>`
  : `<span class="chip${r === "feat/reviews" ? " current" : ""}${r.startsWith("origin/") ? " remote" : ""}">${r}</span>`;
const file = (f) => {
  const [s, path, a, d] = f.split(" ");
  const cut = path.lastIndexOf("/") + 1;
  const name = `<b class="s${s}">${s}</b><span class="path">${path.slice(cut)}<small>${path.slice(0, cut)}</small></span>`;
  return a
    ? `<li class="file">${name}<span class="stat"><span class="add">+${a}</span><span class="del">−${d}</span></span></li>`
    : `<li><button class="file" data-path="${path}" aria-controls="patch">${name}</button></li>`;
};

// History: pick a commit to see what it changed.
const log = $(".log"), detail = $(".detail");
log.innerHTML = LOG.map(([hash, , subject, age, refs], i) =>
  `<li><button type="button" class="commit" data-hash="${hash}" aria-pressed="${i === 0}">${rail(ROWS[i], i)}<span class="subject">${esc(subject)}</span>${refs.map(chip).join("")}<code class="hash">${hash}</code><span class="age">${age}</span></button></li>`).join("");
function show(hash) {
  const [, , subject, age, , files] = LOG.find((c) => c[0] === hash);
  log.querySelectorAll(".commit").forEach((b) => b.setAttribute("aria-pressed", b.dataset.hash === hash));
  detail.innerHTML = `<div class="dtop"><code>${hash}</code><h3>${esc(subject)}</h3>${BODY[hash] ? `<p>${esc(BODY[hash])}</p>` : ""}<p class="by">Sam Lee · ${age} ago</p></div><h4>${files.length} file${files.length > 1 ? "s" : ""} changed</h4><ul class="files">${files.map(file).join("")}</ul>`;
}
show(LOG[0][0]);
log.addEventListener("click", (e) => { const b = e.target.closest(".commit"); if (b) show(b.dataset.hash); });
log.addEventListener("keydown", (e) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  const li = e.target.closest("li");
  const next = step && li && (step > 0 ? li.nextElementSibling : li.previousElementSibling);
  if (next) { e.preventDefault(); $(".commit", next).focus(); }
});

const patches = {
  "src/lib/review.ts": [
    ["hunk", "@@ -34,3 +34,7 @@ export function restore(branch, tree)"],
    ["", "  const id = key(branch, tree);"],
    ["del", "  return store.get(id);"],
    ["add", "  const point = store.get(id);"],
    ["add", "  if (!point || point.branch !== branch) {"],
    ["add", "    return undefined;"],
    ["add", "  }"],
    ["add", "  return point;"],
    ["", "}"],
  ],
  "src/lib/review.test.ts": [
    ["hunk", "@@ -0,0 +1,4 @@"],
    ["add", 'test("reviews stay in one worktree", () => {'],
    ["add", '  save("main", "site", "93f71ac");'],
    ["add", '  expect(restore("main", "docs")).toBeUndefined();'],
    ["add", "});"],
  ],
  "src/components/CommitGraph.tsx": [
    ["hunk", "@@ -72,2 +72,3 @@ function CommitRow()"],
    ["", "  const { hash } = commit;"],
    ["del", "  return <Row commit={commit} />;"],
    ["add", "  const reviewed = hash === checkpoint;"],
    ["add", "  return <Row commit={commit} reviewed={reviewed} />;"],
  ],
  "src/App.tsx": [
    ["hunk", "@@ -118,2 +118,2 @@ function App()"],
    ["", "  const path = worktree.path;"],
    ["del", "  const checkpoint = restore(branch);"],
    ["add", "  const checkpoint = restore(branch, path);"],
  ],
  "notes.md": [
    ["hunk", "@@ -0,0 +1,3 @@"],
    ["add", "# Review checkpoints"],
    ["add", "- Switch between two worktrees."],
    ["add", "- Confirm each remembers its last review."],
  ],
};
$("#p-changes").innerHTML = `<div class="split"><div class="side"><h4>Staged <span class="count">2</span></h4><ul class="files">${
  ["M src/lib/review.ts", "A src/lib/review.test.ts"].map(file).join("")}</ul><h4>Unstaged <span class="count">3</span></h4><ul class="files">${
  ["M src/components/CommitGraph.tsx", "M src/App.tsx", "? notes.md"].map(file).join("")}</ul></div><div class="diff" id="patch" aria-live="polite"></div></div>`;
const changes = document.querySelectorAll("[data-path]");
function showPatch(button) {
  for (const b of changes) b.setAttribute("aria-pressed", b === button);
  const path = button.dataset.path, lines = patches[path];
  const count = (kind) => lines.filter(([k]) => k === kind).length;
  $("#patch").innerHTML = `<p class="dpath"><code>${path}</code> <span class="add">+${count("add")}</span> <span class="del">−${count("del")}</span></p><pre>${
    lines.map(([k, t]) => `<span class="${k}">${k === "add" ? "+ " : k === "del" ? "− " : "  "}${esc(t)}</span>`).join("")}</pre>`;
}
for (const b of changes) b.addEventListener("click", () => showPatch(b));
showPatch(changes[0]);

const ahead = [LOG[0], LOG[1], LOG[3], LOG[7]];
const comparison = [
  "A src/lib/review.ts 56 0", "A src/lib/review.test.ts 8 0", "M src/App.tsx 16 3",
  "A src/components/ReviewsView.tsx 96 0", ...LOG[1][5],
];
$("#p-compare").innerHTML = `<div class="split"><div class="side"><p class="pair"><span class="chip">main</span>←<span class="chip current">feat/reviews</span></p><p class="ahead"><b>${ahead.length}</b> ahead · <b>1</b> behind</p><ul class="mini">${
  ahead.map(([hash, , subject]) => `<li><code>${hash}</code>${esc(subject)}</li>`).join("")}</ul></div><div class="diff"><h4>${comparison.length} files changed</h4><ul class="files">${
  comparison.map(file).join("")}</ul></div></div>`;

$("#p-worktrees").innerHTML = `<ul class="trees">${[
  ["branch-visualizer", "feat/reviews", "~/code/branch-visualizer", "main worktree · modified"],
  ["branch-visualizer-fix-rail-scroll", "fix/rail-scroll", "~/code/branch-visualizer-fix-rail-scroll", "clean"],
  ["branch-visualizer-file-history", "feat/file-history", "~/code/branch-visualizer-file-history", "modified"],
].map(([name, br, path, state]) => `<li><span class="tname">${name}</span><span class="chip">${br}</span><code>${path}</code><span class="state${state.includes("modified") ? " dirty" : ""}">${state}</span></li>`).join("")}</ul>`;

// Tabs, per the WAI-ARIA tabs pattern: arrows move between tabs, Tab enters the panel.
const tabs = [...document.querySelectorAll('[role="tab"]')];
function select(tab) {
  tabs.forEach((t) => {
    const on = t === tab;
    t.setAttribute("aria-selected", on);
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
  });
}
tabs.forEach((t, i) => {
  t.addEventListener("click", () => select(t));
  t.addEventListener("keydown", (e) => {
    const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (n === undefined) return;
    e.preventDefault();
    const to = tabs[(n + tabs.length) % tabs.length];
    select(to);
    to.focus();
  });
});

// Copy buttons. If the clipboard is unavailable (old browser, blocked), select the
// command so ⌘C or Ctrl+C works.
const status = $(".status");
document.querySelectorAll("[data-copy]").forEach((b) =>
  b.addEventListener("click", async () => {
    const code = b.previousElementSibling;
    try {
      await navigator.clipboard.writeText(code.textContent);
      b.textContent = "Copied";
      status.textContent = "Command copied.";
    } catch {
      getSelection().selectAllChildren(code);
      b.textContent = "Selected";
      status.textContent = "Command selected. Press ⌘C or Ctrl+C to copy it.";
    }
    setTimeout(() => (b.textContent = "Copy"), 2000);
  }),
);
