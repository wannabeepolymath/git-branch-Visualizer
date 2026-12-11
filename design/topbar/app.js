// Top bar directions for Branch Visualizer (420×560 popover). Plain JS, no build.
const REPOS = [
  { id: "bv", name: "branch-visualizer", path: "~/code/branch-Visualizer", branch: "main", dirty: 3, behind: 2, ahead: 0, color: "#8b8cf6", wts: ["main", "feat/topbar"] },
  { id: "t3", name: "t3-code", path: "~/code/t3-code", branch: "feat/delegate", dirty: 0, behind: 0, ahead: 1, color: "#4ade80", wts: ["feat/delegate"] },
  { id: "br", name: "brain-v2", mono: "B2", path: "~/code/brain-v2", branch: "main", dirty: 0, behind: 0, ahead: 0, color: "#fbbf24", wts: ["main", "lane/a", "lane/b"] },
  { id: "cb", name: "cardboard-cli", path: "~/code/cardboard-cli", branch: "fix/timeline", dirty: 1, behind: 4, ahead: 0, color: "#f472b6", wts: ["fix/timeline"] },
  { id: "df", name: "dotfiles", path: "~/dotfiles", branch: "master", dirty: 0, behind: 0, ahead: 0, color: "#60a5fa", wts: ["master"] },
  { id: "ws", name: "portfolio-site", path: "~/code/portfolio-site", branch: "main", dirty: 0, behind: 1, ahead: 0, color: "#c4a2f5", wts: ["main"] },
];
const R = (id) => REPOS.find((r) => r.id === id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const initials = (n) => n.split(/[-_ ]/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

const I = {
  recenter: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
  panel: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><rect width="3" height="12" x="4.5" y="6" rx="1" fill="currentColor" stroke="none"/></svg>',
  search: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  fetch: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>',
  pull: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v13"/><path d="m6 12 6 6 6-6"/></svg>',
  gear: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  chev: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
  updown: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>',
  plus: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  branch: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="7" r="2.5"/><path d="M6 8.5v7M18 9.5c0 4-6 3-11 6.5"/></svg>',
  tree: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/></svg>',
};

const ib = (act, icon, label, extra = "") => `<button class="ib ${extra}" data-act="${act}" title="${label}" aria-label="${label}">${I[icon]}</button>`;
const actions = (s) => `${ib("noop", "search", "Search commits")}${ib("fetch", "fetch", "Fetch", s.busy === "fetch" ? "spin" : "")}${ib("noop", "pull", "Pull")}${ib("noop", "gear", "Settings")}`;
const status = (r) =>
  `<span class="st">${r.dirty ? `<span class="d">●${r.dirty}</span>` : ""}${r.behind ? `<span class="b">↓${r.behind}</span>` : ""}${r.ahead ? `<span class="a">↑${r.ahead}</span>` : ""}</span>`;
const dotCls = (r) => (r.dirty ? "dirty" : r.behind ? "behind" : "clean");
const mono = (r) => `<span class="mono" style="background:${r.color}">${r.mono ?? initials(r.name)}</span>`;

// Fake body: proves the switch happened (repo + branch + worktree change).
function body(s) {
  const r = R(s.active);
  const msgs = ["Merge pull request #42", "Cheaper refreshes on big repos", "Quieter file watcher", "Fix tab scroll on switch", "Lighter graph rendering", "Release v1.3.3", "Add release script", "Tag before publishing"];
  return `<div class="body"><div class="side"><div class="h">Branches</div>
    ${[r.branch, "main", "dev", "release/1.3"].filter((b, i, a) => a.indexOf(b) === i).map((b) => `<div class="b ${b === r.branch ? "cur" : ""} trunc">${esc(b)}</div>`).join("")}
    </div><div class="graph"><div class="who">Showing <b>${esc(r.name)}</b> · ${esc(s.wt ?? r.branch)}</div>
    ${msgs.map((m, i) => `<div class="row"><span class="ln"><span class="dot" style="border-color:${i % 3 === 1 ? "#4ade80" : r.color}"></span></span><span class="msg trunc">${m}</span><span class="t">${i + 1}h</span></div>`).join("")}
    </div></div>`;
}

// ---------------- variants ----------------
const V = {};

V.current = {
  title: "Current", tag: "what ships today",
  lede: "Name + chevron opens a list. Tabs only appear if you ⌘-click a repo in that list — most people never find them.",
  notes: ["+pro Compact, one row", "−con Tabs are hidden behind ⌘-click", "−con No status: can't tell which repo is dirty or behind", "−con Switching = 2 clicks every time"],
  init: () => ({ tabs: [] }),
  bar(s) {
    const r = R(s.active);
    const tabs = s.tabs.map(R).map((t) => `<span class="v0-tab ${t.id === s.active ? "on" : ""}"><button class="trunc" data-act="switch" data-id="${t.id}">${esc(t.name)}</button><button class="x" data-act="closeTab" data-id="${t.id}">✕</button></span>`).join("");
    return `<div class="bar">${ib("noop", "recenter", "Reset size & position")}${ib("noop", "panel", "Toggle branch panel")}
      <div style="min-width:0"><button class="v0-sw" data-act="menu" data-m="sw"><span class="trunc">${esc(r.name)}</span><span class="chev">${I.chev}</span></button>
      ${s.menu === "sw" ? `<div class="menu" style="left:8px;width:256px">${REPOS.map((x) => `<button class="mi ${x.id === s.active ? "cur" : ""}" data-act="pick" data-id="${x.id}" style="display:block"><div class="nm trunc">${esc(x.name)}</div><div class="sub trunc">${esc(x.path)}</div></button>`).join("")}
        <div class="sep"></div><button class="mi add" data-act="noop">Add repository…</button><div class="hint">⌘/Ctrl-click to open a tab</div></div>` : ""}</div>
      ${tabs ? `<div style="display:flex;gap:4px;min-width:0;overflow:auto;scrollbar-width:none">${tabs}</div>` : ""}
      <div class="spacer"></div>${actions(s)}</div>`;
  },
};

V.v1 = {
  title: "A · Tab strip", tag: "browser-style",
  lede: "Open projects live in a real tab row above the toolbar. The active tab melts into the bar below. “+” opens any other repo as a new tab.",
  notes: ["+pro Zero-click visibility of everything you have open", "+pro Familiar: works like Chrome / VS Code", "−con Costs ~34px of height in a 560px popover", "−con Gets cramped past ~4 tabs at 420px"],
  init: () => ({ tabs: ["bv", "t3", "br"] }),
  bar(s) {
    const r = R(s.active);
    const closed = REPOS.filter((x) => !s.tabs.includes(x.id));
    return `<div class="v1-tabs">${s.tabs.map(R).map((t) => `<div class="v1-tab ${t.id === s.active ? "on" : ""}" data-act="switch" data-id="${t.id}" title="${esc(t.path)}">
        <span class="sdot ${dotCls(t)}"></span><span class="trunc">${esc(t.name)}</span><button class="x" data-act="closeTab" data-id="${t.id}" aria-label="Close tab">✕</button></div>`).join("")}
      <div style="position:relative"><button class="v1-plus" data-act="menu" data-m="plus" title="Open project">${I.plus}</button></div></div>
      <div class="bar" style="height:36px">${ib("noop", "panel", "Toggle branch panel")}
        <div class="v1-crumb">${I.branch}<b class="trunc">${esc(s.wt ?? r.branch)}</b>${status(r)}</div>
        <div class="spacer"></div>${ib("noop", "recenter", "Reset size & position")}${actions(s)}
        ${s.menu === "plus" ? `<div class="menu" style="left:8px;top:0;width:250px">
          <div class="mh">Open in new tab</div>${closed.length ? closed.map((x) => `<button class="mi" data-act="openTab" data-id="${x.id}">${mono(x)}<span style="min-width:0;flex:1"><div class="trunc">${esc(x.name)}</div><div class="sub trunc">${esc(x.path)}</div></span>${status(x)}</button>`).join("") : `<div class="hint">Every project is already open</div>`}
          <div class="sep"></div><button class="mi add" data-act="noop">${I.plus} Add repository…</button></div>` : ""}
      </div>`;
  },
};

V.v2 = {
  title: "B · Quick switcher", tag: "⌘K / ⌘P palette",
  lede: "One row stays clean. The project chip shows name + branch; click it (or ⌘P) for a searchable list with status, ⌘1–9 shortcuts and “open in tab”.",
  notes: ["+pro Scales to 20+ repos — type 3 letters, hit ↵", "+pro Keyboard-first, matches the global-hotkey workflow", "−con Other open projects are only hinted (dots), not named", "−con Needs ⌘P / ⌘1–9 wired up to shine"],
  init: () => ({ tabs: ["bv", "t3", "cb"], q: "", kb: 0 }),
  bar(s) {
    const r = R(s.active);
    const q = (s.q || "").toLowerCase();
    const list = REPOS.filter((x) => !q || x.name.includes(q) || x.path.toLowerCase().includes(q));
    const row = (x, i) => `<button class="mi ${x.id === s.active ? "cur" : ""} ${i === s.kb ? "kb" : ""}" data-act="pick" data-id="${x.id}">${mono(x)}
      <span style="min-width:0;flex:1"><div class="nm trunc">${esc(x.name)}</div><div class="sub trunc">${I.branch} ${esc(x.branch)} · ${esc(x.path)}</div></span>${status(x)}${i < 9 ? `<kbd>⌘${i + 1}</kbd>` : ""}</button>`;
    return `<div class="bar">${ib("noop", "panel", "Toggle branch panel")}
      <button class="v2-sw ${s.menu === "pal" ? "open" : ""}" data-act="menu" data-m="pal" title="Switch project (⌘P)">${mono(r)}<span class="nm trunc">${esc(r.name)}</span><span class="br trunc">${esc(s.wt ?? r.branch)}</span><span class="chev">${I.updown}</span></button>
      <span class="v2-open" title="${s.tabs.length} open projects">${s.tabs.map((id) => `<button class="v2-chip ${id === s.active ? "on" : ""}" data-act="switch" data-id="${id}" title="${esc(R(id).name)}"></button>`).join("")}</span>
      <div class="spacer"></div>${actions(s)}
      ${s.menu === "pal" ? `<div class="menu v2-pal"><div class="v2-q">${I.search}<input data-in="q" placeholder="Switch project…" value="${esc(s.q || "")}" autofocus><kbd>esc</kbd></div>
        <div class="v2-list">${list.length ? list.map(row).join("") : `<div class="hint" style="padding:12px">No project matches “${esc(s.q)}”</div>`}</div>
        <div class="v2-foot"><span><kbd>↵</kbd> switch</span><span><kbd>⌘↵</kbd> open in tab</span><span style="margin-left:auto"><button class="add" data-act="noop">+ Add repository</button></span></div></div>` : ""}
    </div>`;
  },
};

V.v3 = {
  title: "C · Project rail", tag: "Slack/Discord-style monograms",
  lede: "Every project is a coloured monogram in the bar; the active one expands to show its name. Dots on the others say dirty (yellow) or behind (blue).",
  notes: ["+pro One click to switch, still one row", "+pro Status of all repos at a glance", "−con Monograms need learning; hover for names", "−con 6+ repos crowd the toolbar → pin a subset"],
  init: () => ({ tabs: ["bv", "t3", "br", "cb"] }),
  bar(s) {
    const items = s.tabs.map(R).map((x) => `<button class="v3-item ${x.id === s.active ? "on" : ""}" data-act="switch" data-id="${x.id}" aria-label="${esc(x.name)}">${mono(x)}
      ${x.id === s.active ? `<span class="nm trunc" style="max-width:92px">${esc(x.name)}</span>` : ""}
      ${x.dirty || x.behind ? `<span class="badge" style="background:${x.dirty ? "var(--warn)" : "var(--info)"}"></span>` : ""}<span class="v3-tip">${esc(x.name)}</span></button>`).join("");
    return `<div class="bar">${ib("noop", "panel", "Toggle branch panel")}<div class="v3-rail">${items}</div>
      <div style="flex-shrink:0"><button class="v3-add" data-act="menu" data-m="all" title="All projects">${I.plus}</button>
      ${s.menu === "all" ? `<div class="menu" style="right:8px;width:250px;margin-top:0"><div class="mh">All projects</div>${REPOS.map((x) => `<div class="mi" style="padding:4px 4px 4px 8px"><button style="display:flex;gap:8px;align-items:center;flex:1;min-width:0;text-align:left" data-act="pickPin" data-id="${x.id}">${mono(x)}<span class="trunc">${esc(x.name)}</span></button><button class="v3-pin" data-act="togglePin" data-id="${x.id}">${s.tabs.includes(x.id) ? "Unpin" : "Pin"}</button></div>`).join("")}
        <div class="sep"></div><button class="mi add" data-act="noop">${I.plus} Add repository…</button></div>` : ""}</div>
      <div class="spacer"></div>${actions(s)}</div>`;
  },
};

V.v4 = {
  title: "D · Breadcrumb", tag: "project / branch / worktree",
  lede: "The bar reads as a path: project ▸ worktree. Each segment is its own dropdown. Fetch + pull merge into one sync button that shows ↓behind ↑ahead.",
  notes: ["+pro Puts worktree switching where you look", "+pro One sync button with real counts instead of two blind icons", "−con No “open projects” concept — pure switcher", "−con Long branch names truncate first"],
  init: () => ({ tabs: [] }),
  bar(s) {
    const r = R(s.active);
    const wt = s.wt ?? r.branch;
    return `<div class="bar">${ib("noop", "panel", "Toggle branch panel")}<div class="v4-crumbs">
      <div style="position:relative;min-width:0;display:flex;flex-shrink:0"><button class="v4-seg proj ${s.menu === "p" ? "open" : ""}" data-act="menu" data-m="p">${mono(r)}<span class="trunc">${esc(r.name)}</span></button>
        ${s.menu === "p" ? `<div class="menu" style="left:0;width:260px"><div class="mh">Projects</div>${REPOS.map((x) => `<button class="mi ${x.id === s.active ? "cur" : ""}" data-act="pick" data-id="${x.id}">${mono(x)}<span style="min-width:0;flex:1"><div class="nm trunc">${esc(x.name)}</div><div class="sub trunc">${esc(x.path)}</div></span>${status(x)}</button>`).join("")}
          <div class="sep"></div><button class="mi add" data-act="noop">${I.plus} Add repository…</button></div>` : ""}</div>
      <span class="v4-slash">/</span>
      <div style="position:relative;min-width:0;display:flex"><button class="v4-seg br ${s.menu === "w" ? "open" : ""}" data-act="menu" data-m="w" title="Worktree">${I.tree}<span class="trunc">${esc(wt)}</span>${r.wts.length > 1 ? `<span class="chev">${I.chev}</span>` : ""}</button>
        ${s.menu === "w" ? `<div class="menu" style="left:0;width:220px"><div class="mh">Worktrees · ${esc(r.name)}</div>${r.wts.map((w) => `<button class="mi ${w === wt ? "cur" : ""}" data-act="wt" data-w="${esc(w)}">${I.tree}<span class="nm trunc">${esc(w)}</span></button>`).join("")}</div>` : ""}</div>
      </div><div class="spacer"></div>
      <button class="v4-sync" data-act="fetch" title="Fetch, then pull">${s.busy === "fetch" ? `<span class="ib spin" style="width:auto;height:auto">${I.fetch}</span>` : I.fetch}<span class="b">↓${r.behind}</span><span class="a">↑${r.ahead}</span></button>
      ${ib("noop", "search", "Search commits")}${ib("noop", "gear", "Settings")}</div>`;
  },
};

V.v5 = {
  title: "E · Pinned + overflow", tag: "segmented control",
  lede: "Your 3 favourite projects are a segmented control; everything else lives under “More”. Star a project in the menu to pin it. Picking an unpinned one shows it in the More slot.",
  notes: ["+pro Feels native on macOS, very calm", "+pro Fixed width — never overflows", "−con Hard cap of 3 pins at 420px", "−con Names truncate at ~12 characters"],
  init: () => ({ tabs: ["bv", "t3", "br"] }),
  bar(s) {
    const unpinned = !s.tabs.includes(s.active) ? R(s.active) : null;
    return `<div class="bar">${ib("noop", "panel", "Toggle branch panel")}
      <div class="v5-seg">${s.tabs.map(R).map((x) => `<button class="v5-opt ${x.id === s.active ? "on" : ""}" data-act="switch" data-id="${x.id}" title="${esc(x.path)}"><span class="sdot ${dotCls(x)}"></span><span class="trunc">${esc(x.name)}</span></button>`).join("")}
        <div style="position:relative;display:flex"><button class="v5-more ${s.menu === "more" ? "open" : ""} ${unpinned ? "on" : ""}" data-act="menu" data-m="more">${unpinned ? `<span class="trunc" style="max-width:80px">${esc(unpinned.name)}</span>` : "More"}<span class="chev">${I.chev}</span></button>
        ${s.menu === "more" ? `<div class="menu" style="right:-6px;width:250px">${REPOS.map((x) => `<div class="mi ${x.id === s.active ? "cur" : ""}" style="padding:4px 4px 4px 8px"><button style="display:flex;gap:8px;align-items:center;flex:1;min-width:0;text-align:left" data-act="pick" data-id="${x.id}"><span class="sdot ${dotCls(x)}" style="${x.dirty || x.behind ? "" : "border:1px solid var(--edge)"}"></span><span class="nm trunc">${esc(x.name)}</span>${status(x)}</button><button class="v5-star ${s.tabs.includes(x.id) ? "on" : ""}" data-act="togglePin" data-id="${x.id}" title="${s.tabs.includes(x.id) ? "Unpin" : "Pin (max 3)"}">${s.tabs.includes(x.id) ? "★" : "☆"}</button></div>`).join("")}
          <div class="sep"></div><button class="mi add" data-act="noop">${I.plus} Add repository…</button><div class="hint">★ pins up to 3 projects to the bar</div></div>` : ""}</div>
      </div><div class="spacer"></div>${actions(s)}</div>`;
  },
};

const ORDER = ["current", "v1", "v2", "v3", "v4", "v5"];

// ---------------- state + rendering ----------------
const states = {};
ORDER.forEach((k) => (states[k] = { active: "bv", menu: null, ...V[k].init() }));

function frame(k) {
  const v = V[k], s = states[k];
  return `<section class="card" data-v="${k}"><h2>${v.title}<small>${v.tag}</small></h2><p class="lede">${v.lede}</p>
    <div class="win" data-v="${k}">${v.bar(s)}${body(s)}</div>
    <ul class="notes">${v.notes.map((n) => `<li class="${n[0] === "+" ? "pro" : "con"}">${esc(n.slice(4))}</li>`).join("")}</ul></section>`;
}

function rerender(k) {
  const win = document.querySelector(`.win[data-v="${k}"]`);
  if (!win) return;
  const v = V[k], s = states[k];
  win.innerHTML = v.bar(s) + body(s);
  const inp = win.querySelector("[data-in]");
  if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
}

function route() {
  const k = (location.hash.match(/^#\/(\w+)/) || [])[1] || "all";
  document.getElementById("pg-nav").innerHTML =
    [["all", "All side by side"], ...ORDER.map((o) => [o, V[o].title])].map(([id, t]) => `<a href="#/${id}" class="${id === k ? "on" : ""}">${t}</a>`).join("");
  document.getElementById("pg-main").innerHTML = V[k] ? `<div class="single">${frame(k)}</div>` : `<div class="grid">${ORDER.map(frame).join("")}</div>`;
  document.dispatchEvent(new Event("wf:route"));
}
window.addEventListener("hashchange", route);
route();

// ---------------- interactions ----------------
document.addEventListener("click", (e) => {
  if (e.target.closest(".wf-ui")) return; // never fight the comment layer
  const win = e.target.closest(".win");
  // Click outside any open menu closes it (per frame).
  ORDER.forEach((k) => {
    const inside = win && win.dataset.v === k && e.target.closest(".menu, [data-act]");
    if (states[k].menu && !inside) { states[k].menu = null; rerender(k); }
  });
  const el = e.target.closest("[data-act]");
  if (!el || !win) return;
  const k = win.dataset.v, s = states[k], id = el.dataset.id;
  e.stopPropagation();
  switch (el.dataset.act) {
    case "menu": s.menu = s.menu === el.dataset.m ? null : el.dataset.m; s.q = ""; s.kb = 0; break;
    case "switch": if (e.target.closest("[data-act=closeTab]")) return; s.active = id; s.wt = null; break;
    case "pick":
      if (k === "v2" && (e.metaKey || e.ctrlKey) && !s.tabs.includes(id)) s.tabs.push(id);
      if (k === "current" && (e.metaKey || e.ctrlKey)) { if (!s.tabs.includes(id)) s.tabs.push(id); break; }
      if (k === "v2" && !s.tabs.includes(id)) s.tabs.push(id);
      s.active = id; s.wt = null; s.menu = null; break;
    case "pickPin": if (!s.tabs.includes(id)) s.tabs.push(id); s.active = id; s.wt = null; s.menu = null; break;
    case "openTab": s.tabs.push(id); s.active = id; s.wt = null; s.menu = null; break;
    case "closeTab": {
      if (s.tabs.length === 1 && k === "v1") break; // keep at least one tab
      const i = s.tabs.indexOf(id); s.tabs.splice(i, 1);
      if (s.active === id && s.tabs.length) s.active = s.tabs[Math.max(0, i - 1)];
      s.wt = null; break;
    }
    case "togglePin": {
      const i = s.tabs.indexOf(id);
      if (i >= 0) { if (s.tabs.length > 1) s.tabs.splice(i, 1); }
      else if (k !== "v5" || s.tabs.length < 3) s.tabs.push(id);
      else { s.tabs.shift(); s.tabs.push(id); } // v5: pinning a 4th bumps the oldest
      break;
    }
    case "wt": s.wt = el.dataset.w; s.menu = null; break;
    case "fetch": s.busy = "fetch"; setTimeout(() => { s.busy = null; rerender(k); }, 900); break;
    default: return;
  }
  rerender(k);
});

// Palette typing + keyboard (variant B).
document.addEventListener("input", (e) => {
  if (e.target.dataset.in !== "q") return;
  const s = states.v2; s.q = e.target.value; s.kb = 0; rerender("v2");
});
document.addEventListener("keydown", (e) => {
  if (e.target.closest && e.target.closest(".wf-ui")) return;
  const s = states.v2;
  if (s.menu === "pal") {
    const q = (s.q || "").toLowerCase();
    const list = REPOS.filter((x) => !q || x.name.includes(q) || x.path.toLowerCase().includes(q));
    if (e.key === "Escape") { s.menu = null; }
    else if (e.key === "ArrowDown") { s.kb = Math.min(list.length - 1, s.kb + 1); e.preventDefault(); }
    else if (e.key === "ArrowUp") { s.kb = Math.max(0, s.kb - 1); e.preventDefault(); }
    else if (e.key === "Enter" && list[s.kb]) { const id = list[s.kb].id; if (!s.tabs.includes(id)) s.tabs.push(id); s.active = id; s.wt = null; s.menu = null; }
    else return;
    rerender("v2");
  } else if (e.key === "Escape") {
    ORDER.forEach((k) => { if (states[k].menu) { states[k].menu = null; rerender(k); } });
  }
});
