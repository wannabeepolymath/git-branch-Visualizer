// Settings directions for Branch Visualizer. Plain JS, no build. One shared state, three renderers.
const THEMES = [
  ["ink", "Ink", "Blue-black, cool", ["#0b0d12", "#7aa2ff", "#5ee0b5", "#c792ea"]],
  ["dusk", "Dusk", "Plum, lavender", ["#121019", "#f0a6d8", "#a9b4ff", "#8fe0b9"]],
  ["forest", "Forest", "Green-black, moss", ["#0d1210", "#7fdca4", "#e6c07b", "#8cc8e8"]],
  ["ember", "Ember", "Charcoal, copper", ["#13100e", "#f0a35e", "#e8c37a", "#a8c98a"]],
  ["contrast", "Contrast", "True black, vivid", ["#000000", "#5cb8ff", "#ffc247", "#4ff0a0"]],
  ["linen", "Linen", "Warm light", ["#fbfaf7", "#2a5fa8", "#1f7a52", "#9a5b12"]],
  ["frost", "Frost", "Cool light", ["#f7f9fc", "#1f5fbf", "#a23f86", "#0f7b5f"]],
];
const GIT = [
  ["Files", [["Stage", "git add -- <paths>"], ["Unstage", "git restore --staged -- <paths>"], ["Discard changes", "git restore -- <paths>"], ["Discard untracked", "git clean -f -- <paths>"]]],
  ["Branches", [["Switch / checkout", "git checkout <ref>"], ["New branch", "git branch <name> [<from>]"], ["Rename branch", "git branch -m <old> <new>"], ["Delete branch", "git branch -d <name>"]]],
  ["Remote", [["Fetch", "git fetch --all --prune"], ["Pull", "git pull --ff-only"], ["Publish branch", "git push --set-upstream origin <branch>"], ["Push", "git push <remote> <branch>:<upstream>"], ["Force push", "git push --force-with-lease <remote> <branch>:<upstream>"]]],
  ["Worktree", [["Open", "your default worktree command"]]],
];

const s = {
  theme: "ink",
  repos: [
    { id: "bv", name: "branch-visualizer", path: "~/mySpace/code/branch-Visualizer", color: "#7aa2ff" },
    { id: "t3", name: "t3-code", path: "~/code/t3-code", color: "#5ee0b5" },
    { id: "b2", name: "brain-v2", path: "~/code/brain-v2", color: "#ffb86b" },
    { id: "df", name: "dotfiles", path: "~/dotfiles", color: "#c792ea" },
  ],
  active: "bv",
  shortcut: "⌥⌘B", recording: null,
  launch: true, confirm: true, remote: false, cpp: 200,
  targets: [
    { id: "code", name: "VS Code", cmd: "code {path}" },
    { id: "cursor", name: "Cursor", cmd: "cursor {path}" },
    { id: "term", name: "Terminal", cmd: "open -a Terminal {path}" },
  ],
  def: "code",
  update: "idle", // idle | checking | latest
  A: { sec: "appearance" },
  B: { page: null, q: "" },
  C: { tab: "look" },
};

const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const ini = (n) => n.split(/[-_ ]/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const svg = (d, sz = 14) => `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  back: svg('<path d="m15 18-6-6 6-6"/>'),
  chev: svg('<path d="m9 18 6-6-6-6"/>', 12),
  x: svg('<path d="M18 6 6 18M6 6l12 12"/>', 12),
  plus: svg('<path d="M12 5v14M5 12h14"/>', 12),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', 13),
  palette: svg('<circle cx="13.5" cy="6.5" r="1.2"/><circle cx="17.5" cy="10.5" r="1.2"/><circle cx="8.5" cy="7.5" r="1.2"/><circle cx="6.5" cy="12.5" r="1.2"/><path d="M12 2a10 10 0 0 0 0 20c1 0 1.6-.8 1.6-1.7 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.7 1.7-1.7H16a6 6 0 0 0 6-6c0-4.9-4.5-8.4-10-8.4z"/>'),
  folder: svg('<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z"/>'),
  sliders: svg('<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>'),
  graph: svg('<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7M18 10.5c0 4-6 3-11 5.5"/>'),
  open: svg('<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'),
  update: svg('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>'),
  term: svg('<path d="m4 17 6-6-6-6M12 19h8"/>'),
  check: svg('<path d="M20 6 9 17l-5-5"/>', 12),
};

// ---------- shared controls ----------
const sw = (key, label) => `<button class="sw" role="switch" aria-checked="${s[key]}" aria-label="${esc(label)}" data-act="toggle" data-k="${key}"></button>`;
const keycap = () => s.recording
  ? `<button class="kbd rec" data-act="rec">Press keys… <span>Esc cancels</span></button>`
  : `<button class="kbd" data-act="rec" title="Click, then press a new shortcut">${[...s.shortcut].map((c) => `<kbd>${c}</kbd>`).join("")}</button>`;
const mono = (r) => `<span class="mono" style="background:${r.color}">${ini(r.name)}</span>`;
const swatch = (t) => `<span class="tsw" style="background:${t[3][0]}"><i style="background:${t[3][1]}"></i><i style="background:${t[3][2]}"></i><i style="background:${t[3][3]}"></i></span>`;
const updateRow = () => {
  const label = { idle: "Check for updates", checking: "Checking…", latest: "Check again" }[s.update];
  const note = { idle: "Version 1.5.3", checking: "Version 1.5.3 · looking for a newer one", latest: "Version 1.5.3 is the latest" }[s.update];
  return [note, `<button class="btn" data-act="update" ${s.update === "checking" ? "disabled" : ""}>${s.update === "latest" ? I.check : ""}${label}</button>`];
};
const repoRows = () => s.repos.map((r) => `<div class="li">${mono(r)}<span class="grow min"><b class="trunc">${esc(r.name)}</b><span class="sub trunc">${esc(r.path)}</span></span>${r.id === s.active ? `<span class="chip">Open</span>` : ""}<button class="ib" data-act="rmRepo" data-id="${r.id}" aria-label="Remove ${esc(r.name)}">${I.x}</button></div>`).join("")
  + `<div class="li"><button class="btn" data-act="addRepo">${I.plus}Add repository</button></div>`;
const targetRows = () => s.targets.map((t) => `<div class="li tgt"><input type="radio" name="def-${Math.random().toString(36).slice(2, 6)}" ${s.def === t.id ? "checked" : ""} data-act="def" data-id="${t.id}" aria-label="Use ${esc(t.name)} as default"><input class="field" value="${esc(t.name)}" data-edit="name" data-id="${t.id}" aria-label="Name"><input class="field mono-f grow" value="${esc(t.cmd)}" data-edit="cmd" data-id="${t.id}" aria-label="Command"><button class="ib" data-act="rmTarget" data-id="${t.id}" aria-label="Remove ${esc(t.name)}">${I.x}</button></div>`).join("")
  + `<div class="li"><button class="btn" data-act="addTarget">${I.plus}Add command</button></div>`;
const gitRows = (q = "") => GIT.map(([g, items]) => {
  const hit = items.filter(([a, c]) => !q || (a + " " + c).toLowerCase().includes(q));
  return hit.length ? `<div class="git"><div class="git-h">${g}</div>${hit.map(([a, c]) => `<div class="git-r"><span>${a}</span><code>${esc(c)}</code></div>`).join("")}</div>` : "";
}).join("");
const cppStepper = () => `<span class="step"><button data-act="cpp" data-d="-50" aria-label="Fewer">−</button><input class="field num" value="${s.cpp}" data-edit="cpp" aria-label="Commits per page"><button data-act="cpp" data-d="50" aria-label="More">+</button></span>`;

// ================= A: sidebar =================
const A_SECTIONS = [
  ["appearance", "Appearance", "palette"],
  ["repos", "Repositories", "folder"],
  ["general", "General", "sliders"],
  ["graph", "Graph", "graph"],
  ["open", "Open worktrees", "open"],
  ["updates", "Updates", "update"],
  ["git", "Git commands", "term"],
];
function A() {
  const sec = s.A.sec;
  const row = (title, info, ctl) => `<div class="a-row"><span class="grow"><b>${title}</b>${info ? `<span class="sub">${info}</span>` : ""}</span>${ctl}</div>`;
  const body = {
    appearance: () => `<p class="a-lede">Applies to every window.</p><div class="a-themes">${THEMES.map((t) => `<button class="a-theme ${s.theme === t[0] ? "on" : ""}" data-act="theme" data-t="${t[0]}" aria-pressed="${s.theme === t[0]}">${swatch(t)}<span><b>${t[1]}</b><span class="sub">${t[2]}</span></span></button>`).join("")}</div>`,
    repos: () => `<p class="a-lede">Repositories you can switch between from the top bar.</p><div class="a-list">${repoRows()}</div>`,
    general: () => row("Global shortcut", "Shows or hides the window from anywhere.", keycap()) + row("Launch at login", "", sw("launch", "Launch at login")) + row("Confirm file actions", "Ask before staging and similar actions. Destructive ones always ask.", sw("confirm", "Confirm file actions")),
    graph: () => row("Commits per page", "Between 50 and 1,000.", cppStepper()) + row("Show remote branches", "List remote branches in the sidebar by default.", sw("remote", "Show remote branches")),
    open: () => `<p class="a-lede">Commands that open a worktree. <code>{path}</code> becomes the worktree folder. The selected one is the default.</p><div class="a-list">${targetRows()}</div>`,
    updates: () => { const [n, b] = updateRow(); return row("Branch Visualizer", n, b); },
    git: () => `<p class="a-lede">The git command each button runs. Select a line to copy it.</p>${gitRows()}`,
  }[sec]();
  const cur = A_SECTIONS.find((x) => x[0] === sec);
  return `<div class="bar">${`<button class="ib" aria-label="Back">${I.back}</button>`}<b>Settings</b></div>
  <div class="a-split">
    <nav class="a-rail">${A_SECTIONS.map(([id, label, ic]) => `<button class="${id === sec ? "on" : ""}" data-act="aSec" data-id="${id}">${I[ic]}<span>${label}</span></button>`).join("")}</nav>
    <section class="a-pane scroll"><h2>${cur[1]}</h2>${body}</section>
  </div>`;
}

// ================= B: grouped list + drill-in, searchable =================
function B() {
  const q = s.B.q.trim().toLowerCase();
  const pages = {
    repos: ["Repositories", () => `<div class="grp">${repoRows()}</div><p class="foot">Switch between these from the name in the top bar.</p>`],
    open: ["Open worktrees in", () => `<p class="foot top">Commands that open a worktree. <code>{path}</code> becomes the folder. The selected one is the default.</p><div class="grp">${targetRows()}</div>`],
    git: ["Git commands", () => `<p class="foot top">What each button runs. Select a line to copy it.</p><div class="grp pad">${gitRows()}</div>`],
  };
  if (s.B.page) {
    const [title, body] = pages[s.B.page];
    return `<div class="bar"><button class="ib back-l" data-act="bPage" data-id="">${I.back}<span>Settings</span></button><b class="mid">${title}</b></div><div class="scroll b-body slide">${body()}</div>`;
  }
  const def = s.targets.find((t) => t.id === s.def);
  const theme = THEMES.find((t) => t[0] === s.theme);
  const [un, ub] = updateRow();
  // [group, [label, info, control, searchExtra]]
  const groups = [
    ["Appearance", [
      ["Theme", theme[1], `<span class="b-dots">${THEMES.map((t) => `<button class="dot ${s.theme === t[0] ? "on" : ""}" style="--c:${t[3][0]};--a:${t[3][1]}" title="${t[1]}" aria-label="${t[1]}" data-act="theme" data-t="${t[0]}"></button>`).join("")}</span>`, "dark light colour color"],
    ]],
    ["General", [
      ["Global shortcut", "", keycap(), "hotkey keyboard"],
      ["Launch at login", "", sw("launch", "Launch at login"), "startup"],
      ["Confirm file actions", "Destructive actions always ask.", sw("confirm", "Confirm file actions"), "stage ask"],
    ]],
    ["Graph", [
      ["Commits per page", "", cppStepper(), "history limit"],
      ["Show remote branches", "", sw("remote", "Show remote branches"), "origin sidebar"],
    ]],
    ["Manage", [
      ["Repositories", "", `<span class="val">${s.repos.length}</span>${I.chev}`, s.repos.map((r) => r.name).join(" "), "repos"],
      ["Open worktrees in", "", `<span class="val">${esc(def?.name ?? "None")}</span>${I.chev}`, s.targets.map((t) => t.name + " " + t.cmd).join(" ") + " editor vscode cursor", "open"],
      ["Git commands", "", `${I.chev}`, GIT.flatMap((g) => g[1].flat()).join(" "), "git"],
    ]],
    ["About", [["Branch Visualizer", un, ub, "update version check"]]],
  ];
  const shown = groups.map(([g, rows]) => [g, rows.filter((r) => !q || (g + " " + r[0] + " " + r[1] + " " + r[3]).toLowerCase().includes(q))]).filter((g) => g[1].length);
  const gitHits = q ? gitRows(q) : "";
  return `<div class="bar"><button class="ib" aria-label="Back">${I.back}</button><b>Settings</b></div>
  <div class="b-search"><span>${I.search}</span><input data-edit="bq" data-focus="bq" placeholder="Search settings" value="${esc(s.B.q)}" aria-label="Search settings"></div>
  <div class="scroll b-body">${shown.map(([g, rows]) => `<div class="glabel">${g}</div><div class="grp">${rows.map(([l, info, ctl, , page]) => `<${page ? `button data-act="bPage" data-id="${page}"` : "div"} class="li">
    <span class="grow min"><b>${l}</b>${info ? `<span class="sub">${info}</span>` : ""}</span>${ctl}</${page ? "button" : "div"}>`).join("")}</div>`).join("")}
    ${gitHits ? `<div class="glabel">Git commands matching “${esc(s.B.q)}”</div><div class="grp pad">${gitHits}</div>` : ""}
    ${!shown.length && !gitHits ? `<p class="empty">No setting matches “${esc(s.B.q)}”. Try “theme”, “shortcut” or “push”.</p>` : ""}
  </div>`;
}

// ================= C: preview-first, tabs =================
function preview() {
  const branches = ["main", "feat/settings", "fix/watcher", ...(s.remote ? ["origin/main", "origin/feat/settings"] : [])];
  const commits = [["Settings: three directions", 0], ["Quieter file watcher", 1], ["Merge feat/settings", 0], ["Lane colours follow theme", 2], ["Release v1.5.3", 0], ["Changes: Source Control layout", 1]];
  const lanes = ["var(--lane0)", "var(--lane1)", "var(--lane2)"];
  return `<div class="c-prev" aria-label="Preview of the app in ${s.theme}">
    <div class="c-side">${branches.map((b, i) => `<div class="${i === 1 ? "cur" : ""} ${b.startsWith("origin/") ? "rem" : ""}">${esc(b)}</div>`).join("")}</div>
    <div class="c-graph">${commits.map(([m, l], i) => `<div class="c-c"><span class="c-lanes">${lanes.map((c, j) => `<i style="background:${c};opacity:${j === l ? 1 : j <= 1 ? .35 : 0}"></i>`).join("")}<b style="border-color:${lanes[l]};left:${4 + l * 10}px"></b></span><span class="trunc">${m}</span><span class="t">${i + 1}h</span></div>`).join("")}</div>
  </div>`;
}
function C() {
  const tab = s.C.tab;
  const row = (title, info, ctl) => `<div class="c-row"><span class="grow min"><b>${title}</b>${info ? `<span class="sub">${info}</span>` : ""}</span>${ctl}</div>`;
  const pct = ((s.cpp - 50) / 950) * 100;
  const [un, ub] = updateRow();
  const body = {
    look: () => `${preview()}
      <div class="c-strip">${THEMES.map((t) => `<button class="c-chip ${s.theme === t[0] ? "on" : ""}" data-act="theme" data-t="${t[0]}" aria-pressed="${s.theme === t[0]}"><i style="background:${t[3][0]};box-shadow:inset 0 0 0 3px ${t[3][1]}"></i>${t[1]}</button>`).join("")}</div>
      ${row("Show remote branches", "Lists origin/* in the sidebar.", sw("remote", "Show remote branches"))}
      <div class="c-row col"><span class="row"><b class="grow">Commits per page</b><span class="val">${s.cpp}</span></span><input type="range" min="50" max="1000" step="50" value="${s.cpp}" data-edit="cppr" style="--p:${pct}%" aria-label="Commits per page"><span class="sub row"><span class="grow">50 · faster</span><span>1,000 · more history</span></span></div>`,
    behave: () => row("Global shortcut", "Shows or hides the window from anywhere.", keycap()) + row("Launch at login", "", sw("launch", "Launch at login")) + row("Confirm file actions", "Destructive actions always ask.", sw("confirm", "Confirm file actions"))
      + `<div class="c-h">Open worktrees in</div><p class="sub pad">The selected command is the default. <code>{path}</code> becomes the folder.</p><div class="c-list">${targetRows()}</div>`,
    repos: () => `<div class="c-list">${repoRows()}</div>`,
    about: () => row("Branch Visualizer", un, ub) + `<div class="c-h">Git commands</div><p class="sub pad">What each button runs. Select a line to copy it.</p>${gitRows()}`,
  }[tab]();
  const tabs = [["look", "Look"], ["behave", "Behavior"], ["repos", `Repos <span class="n">${s.repos.length}</span>`], ["about", "About"]];
  return `<div class="bar"><button class="ib" aria-label="Back">${I.back}</button><b>Settings</b></div>
  <div class="c-tabs" role="tablist">${tabs.map(([id, l]) => `<button role="tab" aria-selected="${tab === id}" data-act="cTab" data-id="${id}">${l}</button>`).join("")}</div>
  <div class="scroll c-body">${body}</div>`;
}

// ---------- page ----------
const V = [
  { id: "A", fn: A, title: "A · Sidebar", tag: "like macOS System Settings",
    lede: "A rail of sections on the left, one section at a time on the right. Nothing scrolls past you that you didn't ask for.",
    notes: ["+pro Every section is one click away and always visible", "+pro Scales best to the wide window", "−con At 420 px the rail eats a third of the width", "−con Two clicks to reach a toggle you don't know the home of"] },
  { id: "B", fn: B, title: "B · Grouped list", tag: "searchable, drill-in pages",
    lede: "Short inset groups with search on top. Rarely used lists (repositories, worktree commands, git reference) move to their own page.",
    notes: ["+pro Fits the narrow popover best; the main page is one screen", "+pro Search finds settings and git commands (try “push”)", "+pro Theme is one row of dots instead of a block of cards", "−con Editing repositories or commands is one level deeper"] },
  { id: "C", fn: C, title: "C · Live preview", tag: "theme-first, four tabs",
    lede: "The Look tab opens on a small live copy of the graph; picking a theme or turning on remote branches changes it as you go.",
    notes: ["+pro You see the theme on real branches before living with it", "+pro Four tabs instead of seven headings", "−con The preview costs a third of the window on Look", "−con Git reference is tucked into About"] },
];
const main = document.getElementById("pg-main");
let width = 420;
function render() {
  const focused = document.activeElement?.dataset?.focus;
  const caret = focused ? document.activeElement.selectionStart : null;
  main.innerHTML = V.map((v) => `<article class="card"><h2>${v.title}<small>${v.tag}</small></h2><p class="lede">${v.lede}</p>
    <div class="win" data-theme="${s.theme}" data-v="${v.id}" style="width:${width}px">${v.fn()}</div>
    <ul class="notes">${v.notes.map((n) => `<li class="${n.slice(0, 4) === "+pro" ? "pro" : "con"}">${esc(n.slice(4).trim())}</li>`).join("")}</ul></article>`).join("");
  if (focused) { const el = main.querySelector(`[data-focus="${focused}"]`); el?.focus(); el?.setSelectionRange(caret, caret); }
}

const toast = (msg) => { const t = Object.assign(document.createElement("div"), { className: "pg-toast", textContent: msg }); document.body.append(t); setTimeout(() => t.remove(), 1800); };
const ACT = {
  toggle: (d) => { s[d.k] = !s[d.k]; },
  theme: (d) => { s.theme = d.t; },
  rec: () => { s.recording = true; },
  update: () => { s.update = "checking"; setTimeout(() => { s.update = "latest"; render(); }, 1200); },
  rmRepo: (d) => { const r = s.repos.find((x) => x.id === d.id); s.repos = s.repos.filter((x) => x !== r); toast(`Removed ${r.name}`); },
  addRepo: () => { s.repos.push({ id: "r" + Date.now(), name: "new-project", path: "~/code/new-project", color: "#ff7a90" }); toast("Added new-project"); },
  rmTarget: (d) => { s.targets = s.targets.filter((t) => t.id !== d.id); if (s.def === d.id) s.def = s.targets[0]?.id ?? null; },
  addTarget: () => { s.targets.push({ id: "t" + Date.now(), name: "New", cmd: "code {path}" }); },
  def: (d) => { s.def = d.id; },
  cpp: (d) => { s.cpp = Math.min(1000, Math.max(50, s.cpp + Number(d.d))); },
  aSec: (d) => { s.A.sec = d.id; },
  bPage: (d) => { s.B.page = d.id || null; },
  cTab: (d) => { s.C.tab = d.id; },
};
main.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b || !ACT[b.dataset.act]) return;
  if (b.dataset.act !== "rec") s.recording = null;
  ACT[b.dataset.act](b.dataset);
  render();
});
main.addEventListener("input", (e) => {
  const d = e.target.dataset;
  if (d.edit === "bq") { s.B.q = e.target.value; render(); }
  if (d.edit === "cppr") { s.cpp = Number(e.target.value); render(); }
});
main.addEventListener("change", (e) => {
  const d = e.target.dataset;
  if (d.edit === "cpp") { const n = Math.round(Number(e.target.value)); s.cpp = Number.isFinite(n) ? Math.min(1000, Math.max(50, n)) : s.cpp; render(); }
  if (d.edit === "name" || d.edit === "cmd") { s.targets.find((t) => t.id === d.id)[d.edit] = e.target.value; render(); }
});
// Shortcut recorder: waits for a modifier + key, Esc cancels.
document.addEventListener("keydown", (e) => {
  if (!s.recording) return;
  e.preventDefault(); e.stopPropagation();
  if (e.key === "Escape") { s.recording = null; return render(); }
  if (["Control", "Alt", "Shift", "Meta"].includes(e.key) || !(e.metaKey || e.ctrlKey || e.altKey)) return;
  s.shortcut = (e.ctrlKey ? "⌃" : "") + (e.altKey ? "⌥" : "") + (e.shiftKey ? "⇧" : "") + (e.metaKey ? "⌘" : "") + (e.code.startsWith("Key") ? e.code.slice(3) : e.key.toUpperCase());
  s.recording = null; render();
}, true);
document.getElementById("pg-width").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  width = Number(b.dataset.w);
  for (const x of e.currentTarget.children) x.classList.toggle("on", x === b);
  render();
});
render();
