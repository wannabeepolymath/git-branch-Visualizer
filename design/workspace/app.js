
"use strict";
// All repositories, diffs, pull requests and writes in this design live in memory.
const $ = (s,scope=document)=>scope.querySelector(s);
const shell = $('#shell'), win = $('#window'), layer = $('#layer');
const embed = document.documentElement.hasAttribute('data-embed');
const esc = s => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const paths = {
 branch:"M6 8v8m12-7c0 7-12 2-12 7 M3 5a3 3 0 1 0 6 0a3 3 0 1 0-6 0M3 19a3 3 0 1 0 6 0a3 3 0 1 0-6 0M15 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
 graph:"M5 9v6m14-6v2c0 5-14-1-14 5M2 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0M16 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0M2 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
 commit:"M2 12h5m10 0h5M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0",
 changes:"M13 3H5a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V10zM13 3v7h7M8 12h4m-2-2v4m-2 3h6",
 compare:"M6 9v10h4m8-4V5h-4M8 16l3 3-3 3M16 2l-3 3 3 3M3 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0M15 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
 reviews:"M5 9v6M19 15V9q0-4-4-4h-3m3-3-3 3 3 3M2 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0M2 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0M16 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
 worktrees:"M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zM12 8v4M6 16v-4h12v4",
 search:"M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0M15 15l6 6",
 plus:"M5 12h14M12 5v14", minus:"M5 12h14", down:"m6 9 6 6 6-6",right:"m9 6 6 6-6 6",left:"m15 6-6 6 6 6",
 x:"M6 6l12 12M18 6 6 18", back:"M20 12H4m7-7-7 7 7 7",arrow:"M4 12h16m-7-7 7 7-7 7",
 fetch:"M3 10a9 9 0 0 1 15-4l3 3m0-6v6h-6m6 5a9 9 0 0 1-15 4l-3-3m0 6v-6h6",
 pull:"M12 3v13M6 10l6 6 6-6M4 17v4h16v-4",push:"M12 17V4M6 10l6-6 6 6M4 17v4h16v-4",
 pin:"m14 2 8 8-4 1-5 5-1 5-9-9 5-1 5-5zM8 16l-6 6",
 settings:"M12 9a3 3 0 1 1-.01 0M10 2h4l.8 2.7 2 .9 2.6-1.1 2 3.4-2 2.1v3l2 2.1-2 3.4-2.6-1.1-2 .9L14 21h-4l-.8-2.7-2-.9-2.6 1.1-2-3.4 2-2.1v-3l-2-2.1 2-3.4 2.6 1.1 2-.9Z",
 folder:"M2 6q0-2 2-2h6l2 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2Z",
 file:"M13 3H5v18h14V9zM13 3v6h6",
 code:"m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16",
 tag:"M3 3h9l9 9-9 9-9-9zM7 7h1v1H7z",
 stash:"M3 4h18v5H3zM5 9v11h14V9m-9 4h4", copy:"M8 8h12v13H8zM4 16V3h12",
 check:"m4 12 5 5L20 6", pass:"M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0M7.5 12l3 3 6-6",
 clock:"M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 7v5l3 2",
 history:"M3 10a9 9 0 1 1 2 8M3 4v6h6m3-3v5l3 2",
 grid:"M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z",
 terminal:"M3 4h18v16H3zM7 9l3 3-3 3m6 0h4",swap:"M3 8h17l-4-4m5 12H4l4 4",
 eye:"M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zm7 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
 side:"M3 4h18v16H3zM9 4v16",open:"M14 4h6v6M10 14 20 4M9 5H4v15h15v-5",
 pinmark:"M6 3h12v18l-6-5-6 5Z", ellipsis:"M5 12h.01m6.99 0h.01m6.99 0h.01",
 reset:"M3 8h5V3M3 8a10 10 0 1 1 0 9",desktop:"M2 4h20v13H2zM9 21h6m-3-4v4",
 popover:"M5 6h14v15H5zM10 3h4M5 10h14", filter:"M3 5h18M6 12h12M10 19h4",
 bin:"M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-7 4v7m4-7v7", warn:"M12 3 2 20h20zM12 9v4m0 3v.4",
 github:"M9 21v-3c-4.5 1.5-4.5-2-6-2.5M15 21v-3.5a3 3 0 0 0-1-2.4c3.3-.4 6.9-1.5 6.9-7.1A5.4 5.4 0 0 0 19.5 4 5 5 0 0 0 19.3 1s-1.2-.1-4.2 1.6a14 14 0 0 0-6.2 0C6 .9 4.7 1 4.7 1a5 5 0 0 0-.2 3A5.4 5.4 0 0 0 3.1 8c0 5.6 3.6 6.7 6.9 7.1a3 3 0 0 0-1 2.4",
};
const icon=(name,size=16)=>`<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${name==='ellipsis'?4:1.7}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
const button=(act,html,cls='btn',title='',extra='')=>`<button type="button" data-do="${esc(act)}" class="${cls}" ${title?`title="${esc(title)}" aria-label="${esc(title)}"`:''} ${extra}>${html}</button>`;
const ib=(act,glyph,title,cls='',size=16)=>button(act,icon(glyph,size),`ib ${cls}`,title);
const nameTag=s=>`<span class="name">${esc(s)}</span>`;
const pip=(cls='green')=>`<i class="pip ${cls}"></i>`;
const count=n=>`<span class="count">${n}</span>`;
const chip=(s,cls='muted',i='')=>`<span class="chip ${cls}">${i?icon(i,12):''}${nameTag(s)}</span>`;
const plural=(n,item)=>`${n} ${item}${n===1?'':'s'}`;
const blank=(title,info='',action='',glyph='folder')=>`<div class="blank grow">${icon(glyph,26)}<h2>${esc(title)}</h2>${info?`<p>${esc(info)}</p>`:''}${action}</div>`;
const people=[['Daksh','D','#8ee1bf'],['Mira Shah','MS','#eab1c4'],['Arun Rao','AR','#aacbfc'],['Sam Li','SL','#ebc38b']];
const avatar=n=>`<span class="avatar" style="--t:${people[n][2]}">${people[n][1]}</span>`;
const totals=fs=>fs.reduce(([a,d],f)=>[a+f.add,d+f.del],[0,0]);
const stat=(fs,bars=false)=>{
 const [a,d]=totals(fs);
 const blocks=a+d?Math.max(a?1:0,Math.min(d?4:5,Math.round(5*a/(a+d)))):0;
 return `<span class="stat"><span class="${a?'green':'meta'}">+${a}</span><span class="${d?'red':'meta'}">−${d}</span>${bars?`<i>${Array.from({length:5},(_,i)=>`<b class="${i<blocks?'green':'red'}"></b>`).join('')}</i>`:''}</span>`;
};
function file(path,start,text,status='M') {
 const lines = text.split('\n');
 return {path,start,lines,status,add:lines.filter(l=>l[0]==='+').length,del:lines.filter(l=>l[0]==='-').length};
}
const files = [
file('src/lib/review.ts',12,` export type Checkpoint = {
   branch: string;
   hash: string;
+  worktree: string;
+  reviewedAt: number;
 };
 
-export function key(branch: string) {
-  return branch;
+export function key(branch: string, tree: string) {
+  return [tree, branch].join("/");
 }
@@
 export function saveReview(ref: Ref) {
-  const id = key(ref.branch);
+  const id = key(ref.branch, ref.worktree);
   const point = {
     branch: ref.branch,
     hash: ref.hash,
+    worktree: ref.worktree,
+    reviewedAt: Date.now(),
   };
   store.set(id, point);
 }`),
file('src/components/CommitGraph.tsx',103,` function CommitRow({ commit }: Props) {
+  const seen = useCheckpoint();
+  const isNew = seen.hasNewer(commit.hash);
   return (
-    <div className="commit">
+    <div className="commit" data-new={isNew}>
       <Rail commit={commit} />
+      {isNew && <ReviewDot />}
       <Subject>{commit.subject}</Subject>
     </div>
   );
 }`),
file('src/lib/review.test.ts',1,`+import { expect, test } from "bun:test";
+import { key } from "./review";
+
+test("worktrees have separate checkpoints", () => {
+  const a = key("main", "app");
+  const b = key("main", "demo");
+  expect(a).not.toEqual(b);
+});`,'A'),
file('src/components/Header.tsx',70,` function ProjectRail({ projects }: Props) {
   return (
     <nav aria-label="Projects">
-      {projects.map(renderProject)}
+      {projects.map(project => (
+        <ProjectTab
+          key={project.id}
+          project={project}
+          onSelect={restoreWorkspace}
+        />
+      ))}
     </nav>
   );
 }`),
file('src/App.tsx',48,` const active = settings.activeRepoId;
-const [refs, setRefs] = useState([]);
+const view = useWorkspace(active);
+const [refs, setRefs] = useState(view.refs);
 
 useEffect(() => {
-  setRefs([]);
+  setRefs(view.refs);
+  restoreScroll(view.position);
 }, [active]);`),
file('src/lib/ipc.ts',126,` export type Worktree = {
   path: string;
   branch: string;
+  reviewedAt?: number;
 };
+
+export const review = (hash: string) =>
+  invoke("review", { hash });`),
file('src-tauri/src/git.rs',412,` fn list_refs(repo: &str) -> Result<String, String> {
-    git(repo, &["branch", "-a"])
+    git(repo, &[
+        "for-each-ref",
+        "--sort=-committerdate",
+        "refs/heads",
+        "refs/remotes",
+    ])
 }`),
file('src/index.css',24,` .rail {
-  overflow-x: hidden;
+  overflow-x: auto;
+  scrollbar-width: none;
+  scroll-padding: 12px;
 }
 
 .rail button {
+  flex-shrink: 0;
   height: 28px;
 }`),
file('src/lib/history.ts',1,`+export function fileHistory(path: string) {
+  return invoke("get_file_history", { path });
+}`,'A'),
file('src-tauri/src/watcher.rs',83,` fn refresh(state: &State) {
-    scan_all(state);
+    if state.visible() {
+        scan_active(state);
+    }
 }`),
file('package.json',2,`   "name": "branch-visualizer",
-  "version": "1.3.3",
+  "version": "1.4.0",
   "private": true,`),
file('src/components/ReviewPanel.tsx',1,`+import { Checkpoint } from "../lib/review";
+
+export function ReviewPanel({ point }: Props) {
+  const changes = useCommitsAfter(point.hash);
+  return (
+    <section>
+      <h2>Since last review</h2>
+      <Commits rows={changes} />
+    </section>
+  );
+}`,'A'),
file('src/lib/graph.ts',22,` const active = lanes.map(Boolean);
-const lane = lanes.length;
+const vacant = lanes.indexOf(null);
+const lane = vacant < 0 ? lanes.length : vacant;
 lanes[lane] = commit.hash;`),
file('src/components/WorktreePane.tsx',59,` function open(worktree: Worktree) {
-  return launch(worktree.path);
+  const target = settings.defaultOpenTarget;
+  return launch(worktree.path, target);
 }`),
file('src/lib/search.ts',15,` const term = query.trim();
-return byMessage(term);
+if (term.startsWith("author:")) {
+  return byAuthor(term.slice(7));
+}
+return byMessage(term);`),
file('src/lib/review.ts',34,` export function restore(branch: string, tree: string) {
   const id = key(branch, tree);
-  return store.get(id);
+  const point = store.get(id);
+  if (!point || point.branch !== branch) {
+    return undefined;
+  }
+  return point;
 }
@@
 export function clearReview(ref: Ref) {
-  store.delete(ref.branch);
+  const id = key(ref.branch, ref.worktree);
+  store.delete(id);
 }`),
file('src/lib/filters.ts',39,` export function visible(rows: Row[]) {
-  return rows;
+  return rows.filter(row => !row.hidden);
 }`)
];
const fileSet=ids=>ids.map(id=>files[id]);
const commit=(hash,msg,time,by,parents,ids,body='')=>({hash,msg,time,by,parents,files:fileSet(ids),body});
const commits=[
 commit('93f71ac','Restore checkpoints per worktree','4m',0,['c31b8e2'],[0,2,4],'Keep reviews separate when two worktrees share a branch name. Return to the last reviewed commit on switch.'),
 commit('c31b8e2','Highlight commits since last review','18m',1,['ae40f78'],[1,7]),
 commit('8ab219e','Preserve scroll when reordering projects','32m',2,['8a84188'],[3,7]),
 commit('ae40f78','Add the review panel to history','47m',0,['dd9ad38'],[11,5]),
 commit('4e99734','Release Branch Visualizer 1.4.0','1h',0,['8a84188'],[10]),
 commit('74b6c55','Follow renames in file history','2h',3,['d85e6ad'],[8,6]),
 commit('8a84188','Pin and reorder projects in the rail','3h',0,['7eab97d'],[3,4]),
 commit('dd9ad38','Save branch review checkpoints','4h',0,['7eab97d'],[5]),
 commit('5b7d2e0','Hide filtered rows in the graph','4h',2,['7eab97d'],[16]),
 commit('7eab97d','Add the project rail to the top bar','5h',1,['613ea21'],[3,7]),
 commit('d85e6ad','Show files touched by a commit','6h',3,['613ea21'],[8]),
 commit('613ea21','Merge branch ‘fix/watch-events’','1d',0,['fc4c91b','20db5ec'],[9]),
 commit('20db5ec','Skip refreshes for hidden windows','1d',2,['86112e6'],[9]),
 commit('fc4c91b','Release Branch Visualizer 1.3.3','2d',0,['86112e6'],[10]),
 commit('86112e6','Reduce refresh work on large repos','2d',0,['c2c7443'],[9,6]),
 commit('c2c7443','Copy ref names from the graph','3d',1,['a2e4fa9'],[1]),
 commit('a2e4fa9','Search commits by message or hash','4d',2,['e9d9cc9'],[14,1]),
 commit('e9d9cc9','Open worktrees in the default editor','6d',0,['b9968d5'],[13]),
 commit('b9968d5','Connect worktrees to the graph','7d',3,[],[12,13])
];
const initialRefs={'feat/reviews':'93f71ac',main:'4e99734','fix/rail-scroll':'8ab219e','feat/file-history':'74b6c55','fix/watch-events':'20db5ec','origin/main':'4e99734','origin/feat/reviews':'ae40f78','origin/feat/file-history':'74b6c55','origin/feat/graph-filters':'5b7d2e0','v1.4.0':'4e99734','v1.3.3':'fc4c91b'};
const projects=[
 {name:'branch-visualizer',mono:'BV',color:'#88e0bc',refs:initialRefs,commits},
 {name:'t3-code',mono:'T3',color:'#9cc9fd',feature:'fix/sidebar',task:'Keep the active thread in view',update:'Avoid remounting the sidebar',path:'src/sidebar.tsx'},
 {name:'brain-v2',mono:'B2',color:'#efbf8d',feature:'feat/search',task:'Match notes by title and content',update:'Index recently opened notes',path:'src/search.ts'},
 {name:'cardboard',mono:'CB',color:'#edb1c8',feature:'fix/timeline',task:'Snap clips to the playhead',update:'Preserve gaps between tracks',path:'src/timeline.ts'}
];
const trees=[],prs=[];
// t.op is an unfinished Git operation (here a cherry-pick); edits with conflict:true are unmerged paths.
function tree(p,branch,folder,time,ids=[],staged=0) {
 const t={id:trees.length,p,branch,folder,time,op:null,draft:'',desc:'',stashes:[],edits:[]};
 t.edits=fileSet(ids).map((f,i)=>({...f,staged:i<staged,part:0}));
 trees.push(t);
 return t;
}
// PRs only see what is on origin: commits are read from origin/<branch> and origin/<base>.
function pr(p,num,title,branch,author,reviewed,status,base='main') {
 prs.push({p,num,title,branch,author,reviewed,status,base});
}
const first=tree(0,'feat/reviews','bv-reviews','4m',[15,2,1,4],2);
first.draft='Keep review state scoped to the worktree';
first.stashes=[{message:'Try a compact checkpoint marker',edits:[{...files[7],staged:false,part:0}]}];
tree(0,'main','branch-Visualizer','1h');
tree(0,'fix/rail-scroll','bv-rail','32m',[7]);
tree(0,'feat/file-history','bv-history','2h');
pr(0,48,'Review new commits by worktree','feat/reviews',0,'dd9ad38','ready');
pr(0,46,'Trace a file across renames','feat/file-history',3,'d85e6ad','approved');
projects.slice(1).forEach((p,i)=>{
 const n=i+1;
 const [a,b,c,d]=['f29b0','ac82d','60c4a','b7381'].map((x,j)=>`${x}${n}${j}`);
 const addFile=(path,field)=>files.push(file(path,12,` export function update(state: State) {
-  return state;
+  return { ...state, ${field}: true };
 }`))-1;
 const ids=[addFile(p.path,'ready'),addFile(`src/${['threads','notes','tracks'][i]}.ts`,'visible')];
 p.commits=[commit(a,p.task,['12m','46m','9m'][i],n,[b],[ids[0]]),commit(b,p.update,'2h',0,[c],[ids[1]]),commit(c,'Merge updates from main','1d',0,[d],[ids[0]]),commit(d,'Initialize workspace','4d',n,[],[ids[1]])];
 p.refs={[p.feature]:a,main:c,'origin/main':c,['origin/'+p.feature]:i===0?b:a};
 tree(n,p.feature,p.name+'-dev',p.commits[0].time,i===1?[]:ids,0);
 tree(n,'main',p.name,'1d');
 pr(n,50+n,p.task,p.feature,n,c,['pending','ready','failed'][i]);
});
// Cardboard stopped mid cherry-pick of feat/ripple: src/timeline.ts is unmerged, src/tracks.ts is an unrelated edit.
{
 const cb=projects[3], t=trees.find(w=>w.p===3&&w.branch===cb.feature);
 const head=' export function snap(clip: Clip, playhead: number) {', ours='  return Math.round(clip.start / playhead) * playhead;', theirs='  return ripple(clip, playhead);';
 const picked=files.push(file('src/timeline.ts',12,`${head}\n-  return clip.start;\n+${theirs}\n }`))-1;
 const pick=commit('5e1c0a2','Ripple-delete clips on the timeline','3h',2,[cb.refs.main],[picked]);
 cb.commits.splice(2,0,pick);
 Object.assign(cb.refs,{'feat/ripple':pick.hash,'origin/feat/ripple':pick.hash});
 const unmerged=file('src/timeline.ts',12,`${head}\n+<<<<<<< HEAD (${cb.feature})\n+${ours}\n+=======\n+${theirs}\n+>>>>>>> ${pick.hash} (${pick.msg})\n }`,'U');
 const resolved={ours:null,theirs:file('src/timeline.ts',12,`${head}\n-${ours}\n+${theirs}\n }`)};
 t.op={kind:'cherry-pick',hash:pick.hash,msg:pick.msg,from:'feat/ripple'};
 t.edits=[{...unmerged,conflict:true,fromOp:true,resolved,ours,theirs,staged:false},...t.edits.filter(f=>f.path!=='src/timeline.ts')];
 t.draft=pick.msg;
}
const views={history:['graph','History'],changes:['changes','Changes'],compare:['compare','Compare'],worktrees:['worktrees','Worktrees'],reviews:['reviews','Reviews']};
const state={
 t:0, last:projects.map((p,i)=>trees.find(t=>t.p===i).id), view:'history', theme:'obsidian', pin:false,
 palette:0, compact:false, hideSide:false, narrowDetail:false, mode:'unified', diff:0,
 pr:0, prFilter:'All', filter:'All', workQuery:'', group:'All projects', searchOpen:false,
 pinned:projects.map(()=>true), viewed:new Set(), fetch:'2m ago', auto:false,editor:'VS Code', confirm:true,
 oldPath:'history', review:null, collapsed:new Set(),
};
const treeNow=()=>trees[state.t];
const project=()=>projects[treeNow().p];
const refType=n=>n.startsWith('origin/')?'remote':/^v\d/.test(n)?'tag':'local';
const tip=(ref,p=project())=>p.refs[ref]??ref;
const getCommit=(ref,p=project())=>p.commits.find(c=>c.hash===tip(ref,p));
function history(ref,p=project()) {
 const found=new Set();
 const visit=h=>{if(found.has(h))return;const c=getCommit(h,p);if(c){found.add(c.hash);c.parents.forEach(visit)}};
 visit(tip(ref,p));return p.commits.filter(c=>found.has(c.hash));
}
const range=(base,head,p=project())=>{
 const shared=new Set(history(base,p));
 return history(head,p).filter(c=>!shared.has(c));
};
// cs is newest first. A path touched by several commits keeps every hunk, oldest first.
// ponytail: hunks are listed, not re-diffed; a real app shows the net base...head patch.
function changedFiles(cs){
 const byPath=new Map();
 for(const f of cs.flatMap(c=>c.files)){
  const newer=byPath.get(f.path);
  byPath.set(f.path,newer?file(f.path,f.start,[...new Set([...chunks(f),...chunks(newer)])].join('\n@@\n'),f.status):f);
 }
 return [...byPath.values()];
}
const ahead=(t=treeNow())=>range('origin/'+t.branch,t.branch,projects[t.p]).length;
const behind=t=>tracked(t)?range(t.branch,'origin/'+t.branch,projects[t.p]).length:0;
const tracked=t=>!!projects[t.p].refs['origin/'+t.branch];
const refNames=(c,p=project())=>Object.keys(p.refs).filter(k=>p.refs[k]===c.hash);
const activePR=(t=treeNow())=>prs.find(p=>p.p===t.p&&p.branch===t.branch);
const localName=r=>r.replace(/^origin\//,'');
const prHead=p=>'origin/'+p.branch, prBase=p=>'origin/'+p.base;
const prCommits=p=>range(prBase(p),prHead(p),projects[p.p]);
const unseen=p=>range(p.reviewed,prHead(p),projects[p.p]);
const unpushed=p=>range(prHead(p),p.branch,projects[p.p]);
const unmerged=t=>t.edits.filter(f=>f.conflict);
const opLabel=t=>`${t.op.kind==='cherry-pick'?'Cherry-picking':'Merging'} ${t.op.hash}`;
const monogram=i=>`<span class="monogram" style="--t:${projects[i].color}">${esc(projects[i].mono)}</span>`;
const routeTab=(action,label,on=false)=>button(action,label,'route','',on?'aria-current="page"':'');
const select=(id,items,value,label)=>`<select id="${id}" aria-label="${label}">${items.map(k=>`<option ${k===value?'selected':''}>${esc(k)}</option>`).join('')}</select>`;
const search=(id,ph,value='')=>`<label class="ctrl">${icon('search',15)}<input type="search" id="${id}" aria-label="${esc(ph)}" placeholder="${esc(ph)}" value="${esc(value)}"></label>`;
// A commit sets the checkpoint of the published PR containing it; otherwise a local checkpoint on the branch in view.
const scopeBranch=()=>ctx().ref&&refType(ctx().ref)==='local'?ctx().ref:treeNow().branch;
function checkpointTarget(c,p=project()){
 const pr=prs.find(x=>x.p===treeNow().p&&prCommits(x).includes(c));
 const branch=[scopeBranch(),...Object.keys(p.refs).filter(r=>refType(r)==='local')].find(r=>history(r,p).includes(c));
 return {pr,branch};
}
function checkpointMarks(){
 const out={};
 for(const [b,h] of Object.entries(project().local??{}))out[h]={local:true,title:'Local checkpoint · '+b};
 for(const x of prs.filter(x=>x.p===treeNow().p))out[x.reviewed]={title:`PR #${x.num} checkpoint`};
 return out;
}
const ctx=()=>treeNow().ctx??={ref:'',query:'',hash:tip(treeNow().branch),scroll:0,base:'main',head:treeNow().branch==='main'?Object.keys(project().refs)[0]:treeNow().branch,tab:'Files'};


function chrome() {
 const t=treeNow(), p=project(), here=state.view;
 const projectsBar=projects.map((r,i)=>{
   const active=t.p===i;
   if(!active&&!state.pinned[i])return '';
   const dirty=trees.some(w=>!w.removed&&w.p===i&&w.edits.length);
   const bad=trees.some(w=>!w.removed&&w.p===i&&w.op);
   return button('project:'+i,monogram(i)+(active?nameTag(r.name):bad?pip('red'):dirty?pip('orange'):''),'repo',r.name,active?'aria-current="true"':'');
 }).join('');
 const outgoing=tracked(t)?ahead(t):0;
 const nav=Object.entries(views).map(([k,[glyph,label]])=>routeTab('go:'+k,icon(glyph,15)+label+(k==='changes'&&t.edits.length?count(t.edits.length):''),k===here)).join('');
 return `<header class="top">
  <div class="projects">${projectsBar}</div>${ib('projects','plus','All projects')}${'<div class="divider"></div>'}
  ${button('switch',icon('branch',15)+nameTag(t.branch)+icon('down',12),'btn branch','Working branch · '+t.branch)}
  ${outgoing?button('outgoing',`↑${outgoing}`,'chip green wide','Preview outgoing commits'):''}
  <div class="grow"></div>
  ${button('palette',icon('search',15)+'<span class="grow ellipsis">Jump to…</span><kbd>⌘ K</kbd>','cmd','Command palette')}
  ${ib('fetch','fetch','Fetch all remotes','wide')}${ib('pull','pull','Pull into '+t.branch,'wide')}${ib('push','push',tracked(t)?'Push '+t.branch:'Publish '+t.branch,'wide')}
  <div class="divider wide"></div>${ib('pin','pin',state.pin?'Unpin window':'Keep window open','wide'+(state.pin?' on':''))}
  ${ib('settings','settings','Settings','wide'+(here==='settings'?' on':''))}
  ${ib('more','ellipsis','More actions','only-medium')}
  </header>
  <nav class="nav" aria-label="Workspace">${nav}<div class="grow"></div>
  ${button('open',icon('terminal',15)+'Open in'+icon('down',13),'btn not-small','Open worktree in…')}
  </nav>`;
}
// Sync label shared by the footer and worktree rows: ↑ahead ↓behind, Publish, or '' when in sync.
function syncText(t){
 if(!tracked(t))return 'Publish';
 const a=ahead(t),b=behind(t);
 return [a?'↑'+a:'',b?'↓'+b:''].filter(Boolean).join(' ');
}
const syncTitle=t=>!tracked(t)?`Publish ${t.branch} to origin`:`${plural(ahead(t),'commit')} to push, ${behind(t)} to pull · origin/${t.branch}`;
const prBadge=(pr,cls='')=>pr?button('pr:'+prs.indexOf(pr),icon('reviews',12)+'#'+pr.num,'prRef '+prClass(pr)+' '+cls,`PR #${pr.num} · ${prLabel(pr)}`):'';
function footer(){
 const t=treeNow(),context=state.view==='worktrees'?'All projects':'~/code/'+t.folder, sync=syncText(t);
 return `<footer class="foot">
 ${button('switch',icon('folder',13)+nameTag(context),'trail not-small','Focused worktree')}
 ${button('switch',icon('branch',13)+nameTag(t.branch),'trail only-small','Working branch · '+t.branch)}
 ${sync?button('syncfor:'+t.id,sync,'footsync '+(tracked(t)?'green':'sky'),syncTitle(t)):''}${prBadge(activePR(t))}
 <div class="grow"></div>${state.pin?icon('pin',13):''}
 ${button('stash',icon('stash',13)+`Stashes ${t.stashes.length}`,'not-small')}${'<div class="divider not-small"></div>'}
 ${button('fetch',icon('fetch',12)+'<span class="not-small">Fetched</span>'+state.fetch,'','Refresh remote references · fetched '+state.fetch)}
 ${button('palette',icon('terminal',13)+'Commands','wide')}${ib('settings','settings','Settings','only-small sm',14)}</footer>`;
}
function branchPane() {
 const p=project(), t=treeNow(), r=ctx().ref;
 const group=(id,label,glyph)=>{
   const names=Object.keys(p.refs).filter(n=>refType(n)===id);
   if(!names.length)return '';
   const closed=state.collapsed.has(id);
   return button('fold:'+id,`<span class="row">${icon(closed?'right':'down',12)}${label}</span>${names.length}`,'group')+
   (closed?'':names.map(n=>{
    const w=id!=='tag'&&trees.find(w=>w.p===t.p&&w.branch===localName(n)&&!w.removed),current=t.branch===n;
    return `<div class="item${r===n?' selected':''}" data-branch="${esc(n)}">
     ${button('focus:'+n,`<span class="${current?'green':'meta'}">${icon(glyph,14)}</span>`+nameTag(n)+(current?pip():'')+(n==='fix/watch-events'?chip('Gone','orange'):''),'grow',n)}
     ${w&&w!==t?ib('tree:'+w.id,'worktrees','Focus '+w.folder,'sm',13):''}
     ${button('branchmenu:'+n,icon('ellipsis',14),'ib more sm','Actions for '+n)}
     </div>`;
   }).join(''));
 };
 return `<aside class="side branchlist">
  <div class="bar"><h2>Branches</h2>${ib('newbranch','plus','New branch','sm')}${ib('side','side','Hide branches','sm')}</div>
  <div class="scroll padlist"><div class="item${!r?' selected':''}">${button('focus:',icon('graph',15)+'All branches','grow')}</div>
  ${group('local','Local','branch')}${group('remote','Remotes','branch')}${group('tag','Tags','tag')}</div>
  <div class="sidebottom">${button('cleanup',icon('filter',14)+'Branch cleanup','btn')}${button('stash',icon('stash',14)+'Stashes'+count(t.stashes.length),'btn')}</div>
 </aside>`;
}
// Topological rows keep a lane open until the parent commit is reached.
function lanes(cs) {
 const pending=[];
 const out=cs.map(c=>{
  const active=pending.map(Boolean);
  const ins=pending.flatMap((h,i)=>h===c.hash?[i]:[]);
  const free=()=>pending.includes(null)?pending.indexOf(null):pending.length;
  const lane=ins[0]??free();
  for(const i of ins.slice(1))pending[i]=null;
  pending[lane]=c.parents[0]??null;
  const outs=c.parents.length?[lane]:[];
  for(const h of c.parents.slice(1)){
   const j=pending.includes(h)?pending.indexOf(h):free();
   pending[j]=h;outs.push(j);
  }
  return {lane,ins,outs,pass:active.flatMap((v,i)=>v&&!ins.includes(i)?[i]:[])};
 });
 return out.map(({lane,ins,outs,pass})=>{
  const x=n=>9+n*15, col=n=>`var(--lane${n%4})`;
  const line=(p,n)=>`<path d="${p}" stroke="${col(n)}"/>`;
  return {lane,svg:`<svg aria-hidden="true" class="rail" width="${pending.length*15+5}" height="35" viewBox="0 0 ${pending.length*15+5} 36" preserveAspectRatio="none" fill="none" stroke-width="1.8">
   ${pass.map(i=>line(`M${x(i)} 0V36`,i)).join('')}
   ${ins.map(i=>line(`M${x(i)} 0C${x(i)} 12 ${x(lane)} 6 ${x(lane)} 18`,i)).join('')}
   ${outs.map(i=>line(`M${x(lane)} 18C${x(lane)} 30 ${x(i)} 24 ${x(i)} 36`,i)).join('')}
   <circle cx="${x(lane)}" cy="18" r="4.1" stroke="${col(lane)}" fill="${outs.length>1?'var(--bg)':col(lane)}"/>
   </svg>`};
 });
}
const statusClass=s=>s==='A'?'green':s==='U'?'red':'orange';
function fileRow(f,index,action,on=false,tail='',bars=false) {
 const pieces=f.path.split('/'), name=pieces.pop();
 return `<div class="file-row${on?' selected':''}">
 ${button(action+':'+index,`<span class="fstatus ${statusClass(f.status)}">${esc(f.status)}</span><span class="path ellipsis">${esc(name)} <span class="directory">${esc(pieces.join('/'))}</span></span>`+stat([f],bars),'grow',f.path)}
 ${tail}</div>`;
}
function detail(c) {
 if(!c)return '';
 const refs=Object.keys(project().refs).filter(r=>!r.startsWith("origin/")&&history(r).includes(c));
 const {pr}=checkpointTarget(c);
 const waiting=!pr&&prs.find(p=>p.p===treeNow().p&&unpushed(p).includes(c));
 const sync=waiting&&trees.find(w=>!w.removed&&w.p===waiting.p&&w.branch===waiting.branch);
 return `<aside class="inspector" data-sub="commit">
 <div class="bar slim">
 ${ib('close-detail','back','Return to history','only-medium sm')}
 ${button('copy:'+c.hash,icon('commit',15)+`<code>${c.hash}</code>`+icon('copy',13),'btn tight','Copy commit hash')}
 <div class="grow"></div>${ib('commitmenu:'+c.hash,'ellipsis','Commit actions','sm')}${ib('close-detail','x','Close details','sm not-medium')}
 </div>
 <div class="scroll">
 <div class="detailTop"><h2>${esc(c.msg)}</h2>${c.body?`<p>${esc(c.body)}</p>`:''}
 <div class="row byline">${avatar(c.by)}<span>${people[c.by][0]}</span><span class="meta">${c.time==='now'?'just now':c.time+' ago'}</span></div>
 ${pr?button('pr:'+prs.indexOf(pr),icon('reviews',14)+`<span class="ellipsis">#${pr.num} ${esc(pr.title)}</span>`+icon('right',13),'prLink'):''}
 ${waiting?`<div class="localnote">${icon('push',14)}<span class="grow">Local only · joins PR #${waiting.num} after you push ${esc(waiting.branch)}</span>${sync?button('syncfor:'+sync.id,'Push','btn tight'):''}</div>`:''}
 </div>
 <div class="bar slim topline"><h3 class="grow">${plural(c.files.length,'file')} changed</h3>${stat(c.files)}</div>
 <div class="padlist">${c.files.map((f,i)=>fileRow(f,i,'commitdiff')).join('')}</div>
 <div class="contained topline"><h3>Included in</h3><div class="row wrap">${refs.length?refs.map(n=>button('focus:'+n,icon(refType(n)==='tag'?'tag':'branch',12)+nameTag(n),'chip muted')).join(''):'<span class="meta">No local branches</span>'}</div></div>
 </div>
 </aside>`;
}
function commitRows(cs,graph,selected,action='pick'){
 const rails=graph?lanes(cs):[], marks=checkpointMarks();
 return cs.map((c,i)=>{
 const allRefs=refNames(c);
 const ref=allRefs.find(s=>refType(s)!=='remote')??allRefs[0];
 // Chips take their lane colour; tags keep the tag glyph, the current branch gets a ring and dot.
 const kind=refType(ref||''), current=ref===treeNow().branch;
 const tone=graph?`style="color:var(--lane${rails[i].lane%4})"`:'';
 const cls=(graph?'':kind==='tag'?'orange':current?'green':'sky')+(current?' current':'')+(kind==='tag'?' tagchip':'');
 const titles=(current?'Current branch · ':'')+allRefs.join(', ');
 const mark=marks[c.hash];
 return `<div class="commitrow${selected===c.hash?' selected':''}" data-hash="${c.hash}">
 ${button(action+':'+c.hash,`${graph?rails[i].svg:icon('commit',15)}${nameTag(c.msg)}${mark?`<span class="ckpt ${mark.local?'meta':'sky'}" title="${esc(mark.title)}">${icon('pinmark',12)}</span>`:''}`,'grow',c.msg)}
 ${ref?button('copy:'+ref,(current?pip():'')+icon(kind==='tag'?'tag':'branch',11)+nameTag(ref),'chip '+cls,titles,tone):''}
 ${button('copy:'+c.hash,c.hash,'hash mono','Copy '+c.hash)}<span class="when">${c.time}</span>
 </div>`}).join('');
}
function matches(c,q) {
 return q.toLowerCase().trim().split(/\s+/).every(word=>{
  const [token,term]=word.split(':');
  if(!term)return [c.msg,c.hash,c.body].join(' ').toLowerCase().includes(word);
  if(token==='author')return people[c.by][0].toLowerCase().includes(term);
  if(token==='file')return c.files.some(f=>f.path.toLowerCase().includes(term));
  if(token==='since'||token==='after'||token==='before'){
    const stamp=new Date(2026,11,12,15).getTime()-parseInt(c.time||0)*({m:60000,h:3600000,d:86400000}[c.time.slice(-1)]??0);
    return token==='before'?stamp<Date.parse(term):stamp>=Date.parse(term);
  }
  return false;
 });
}
function historyView(){
 const t=treeNow(), v=ctx(), b=scopeBranch(), pr=prs.find(x=>x.p===t.p&&x.branch===b), changes=pr?unseen(pr).length:0;
 const local=project().local?.[b], localNew=local?range(local,b).length:0;
 const cs=(v.ref?history(v.ref):project().commits).filter(c=>matches(c,v.query));
 const selected=cs.find(c=>c.hash===v.hash);
 const show=selected&&!v.closed;
 return `${state.hideSide?'':branchPane()}
 <div class="stack grow graphPane">
 <div class="bar">
 ${ib('side','side','Show branches',state.hideSide?'sm':'sm only-medium')}
 <h1 class="ellipsis">${v.ref?esc(v.ref):'Commit history'}</h1>
 ${changes?button('since:'+prs.indexOf(pr),icon('reviews',14)+`<span class="not-small">PR #${pr.num} ·</span>${changes} new`,'btn tight ckbtn sky',`PR #${pr.num} · ${plural(changes,'published commit')} since its checkpoint`):''}
 ${local?button('localsince:'+b,icon('pinmark',14)+`<span class="not-small">Local ·</span>${localNew} since`,'btn tight ckbtn',`Local checkpoint on ${b} at ${local} · ${plural(localNew,'commit')} since`):''}
 ${ib('search','search','Search commits','sm'+(state.searchOpen||v.query?' on':''))}
 ${ib('historyfilter','filter','Filter history','sm')}
 </div>
 ${state.searchOpen||v.query?`<div class="searchrow">${search('historySearch','Message, hash, author:, file: or since:YYYY-MM-DD',v.query)}${ib('clearsearch','x','Clear search','sm')}</div>`:''}
 ${t.edits.length||t.op?button('go:changes',pip(t.op?'red':'orange')+`<span class="ellipsis grow">${t.op?opLabel(t)+(unmerged(t).length?` · ${plural(unmerged(t).length,'conflict')}`:' · ready to commit'):'Uncommitted changes'}</span><span class="meta">${plural(t.edits.length,'file')}</span>${stat(t.edits)}${icon('right',13)}`,'working'):''}
 <div class="scroll graphscroll">${cs.length?commitRows(cs,!v.query,show?selected.hash:''):blank('No matching commits','Try a message, author, file or hash.',button('clearsearch','Clear filter','btn outline'),'search')}</div></div>
 ${show?detail(selected):''}`;
}
function render(){
 const t=treeNow();
 win.dataset.theme=state.theme;
 win.classList.toggle('compact',state.compact);
 win.classList.toggle('detail-open',state.narrowDetail);
 $('#sizes').innerHTML=`<div class="sizes">${['Expanded','Popover'].map((n,i)=>button('size:'+i,icon(i?'popover':'desktop',14)+`<span class="full-label">${n}</span>`,Number(state.compact)===i?'current':'',i?'420 × 560 popover':'Expanded window')).join('')}</div>${ib('reset','reset','Reset the demo')}`;
 const draw={history:historyView,compare:compareView,changes:changesView,worktrees:worktreeView,reviews:reviewView,settings:settingsView,empty:emptyView};
 const body=draw[state.view]();
 shell.innerHTML=state.view==='empty'?body:`${chrome()}<main class="view" data-view="${state.view}">${body}</main>${footer()}`;
 if($('.graphscroll'))$('.graphscroll').scrollTop=ctx().scroll;
 document.title=`${views[state.view]?.[1]??'Branch Visualizer'} · ${projects[t.p].name} · Preview`;
 document.dispatchEvent(new Event('wf:route'));
}


const chunks=f=>f.lines.join('\n').split('\n@@\n');
const basename=f=>f.path.split('/').pop();
function parts(t=treeNow()){
 const staged=[],unstaged=[],conflicts=[];
 for(const f of t.edits) {
  if(f.conflict){conflicts.push({...f,original:f,staged:false});continue}
  const bits=chunks(f);
  const flags=f.flags??bits.map(()=>f.staged);
  for(const enabled of [true,false]){
   const ids=flags.flatMap((v,i)=>v===enabled?[i]:[]);
   if(!ids.length)continue;
   const sub=file(f.path,f.start,ids.map(i=>bits[i]).join('\n@@\n'),f.status);
   (enabled?staged:unstaged).push({...sub,original:f,ids,staged:enabled});
  }
 }
 return {staged,unstaged,conflicts};
}
function paint(code){
 return esc(code).replace(/(&quot;.*?&quot;)|\b(export|import|function|const|if|type|return|from|undefined|true|false|fn|let|use|struct|pub)\b|\b(string|number|boolean|Ref|Props|State|Checkpoint)\b/g,(m,a,b)=>`<span class="${a?'orange':b?'sky':'type'}">${m}</span>`);
}
function diffLines(f,{live=false,mode=state.mode}={}){
 return chunks(f).map((part,i)=>{
   const lines=part.split('\n');
   const index=f.ids?f.ids[i]:i;
   const first=f.start+24*index;
   const staged=f.staged;
   let old=first, next=first;
   const split=mode==='split';
   const cell=(x,k='')=>`<span class="ln ${k}">${x}</span>`;
   const tr=(line,a,b)=>`<div class="codeLine ${line[0]==='+'?'inserted':line[0]==='-'?'removed':''}">${cell(a)}${split?'':cell(b)}<span class="sign">${line[0]??' '}</span><code>${paint(line.slice(1))}</code></div>`;
   const row=(line='',right='')=>`<div class="splitpair">${tr(line,line?old++:'')}${tr(right,right?next++:'')}</div>`;
   const contents=[];
   for(let j=0;j<lines.length;){
     const line=lines[j];
     if(!split){contents.push(tr(line,line[0]==='+'?'':old++,line[0]==='-'?'':next++)); j++;continue;}
     if(!/^[+-]/.test(line)){contents.push(row(line,line)); j++;continue;}
     const del=[],add=[];
     while(j<lines.length&&lines[j][0]==='-')del.push(lines[j++]);
     while(j<lines.length&&lines[j][0]==='+')add.push(lines[j++]);
     for(let k=0;k<Math.max(add.length,del.length);k++)contents.push(row(del[k],add[k]));
   }
   const header=`@@ -${f.status==='A'?0:first},${old-first} +${first},${next-first} @@`;
   return `<div class="hunk"><div class="hunkhead"><code>${header}</code>${live?button('hunk:'+index,icon(staged?'minus':'plus',13)+(staged?'Unstage hunk':'Stage hunk'),'btn tight'):''}</div><div class="codeblock ${split?'split':''}">${contents.join('')}</div></div>`;
 }).join('');
}
const isViewed=f=>state.viewed.has(viewedKey(f));
const viewBox=(i,f,label='')=>button('viewed:'+i,`<i class="box">${icon('check',11)}</i>${label}`,'viewbox'+(label?' btn outline':''),'Viewed · '+f.path,`role="checkbox" aria-checked="${isViewed(f)}"`);
function diffPanel(f,kind,tail=''){
 if(!f)return `<section class="stack grow diff">${blank(kind==='changes'?'Working tree clean':'No files changed','',kind==='changes'?button('go:history','View history','btn outline'):'','pass')}</section>`;
 const isChange=kind==='changes';
 const act=!isChange?viewBox(state.diff,f,'Viewed'):f.conflict?button('resolve:'+f.path,'Resolve…','btn outline'):button('stagefile',f.staged?'Unstage':'Stage','btn outline');
 return `<section class="stack grow diff" data-sub="diff">
 <div class="bar filebar">${ib('back-list','back','Show files','only-small sm')}
 <span class="fstatus ${statusClass(f.status)}">${f.status}</span><strong class="ellipsis grow" title="${esc(f.path)}">${esc(f.path)}</strong>${stat([f])}
 <div class="divider not-small"></div>${ib('filehistory','history','File history','sm')}${ib('openfile','open','Open file in '+state.editor,'sm not-small')}
 ${act}
 </div>
 <div class="scroll diffscroll">${diffLines(f,{live:isChange&&!f.conflict,mode:win.clientWidth<770?'unified':state.mode})}</div>${tail}
 </section>`;
}
const displayMode=()=>`<div class="seg mode">${['unified','split'].map(m=>button('mode:'+m,m==='split'?'Split':'Unified',state.mode===m?'on':'')).join('')}</div>`;
const viewedKey=f=>[treeNow().p,tip(ctx().base),tip(ctx().head),f.path].join('|');
function compareData(){
 const {base,head}=ctx(), cs=range(base,head), fs=changedFiles(cs);
 return {cs,fs,viewed:fs.filter(isViewed).length};
}
const comparedPR=()=>prs.find(p=>p.p===treeNow().p&&p.branch===localName(ctx().head));
const fileAt=()=>state.view==='changes'?selectedEdit():compareData().fs[state.diff];
function compareView(){
 const v=ctx(),{cs,fs,viewed}=compareData(), rv=prs[state.review], pr=rv??comparedPR();
 if(!fs[state.diff])state.diff=0;
 const part=v.tab==='Files', todo=fs.findIndex(f=>!isViewed(f));
 // Direction reads base ← head everywhere (Compare, Reviews, PR form).
 const endpoint=k=>button('endpoint:'+k,icon(refType(v[k])==='tag'?'tag':getCommit(v[k])?.hash===v[k]?'commit':'branch',14)+`<span class="hint">${k}</span>`+nameTag(v[k])+icon('down',12),'btn outline endpoint',`Choose ${k} · ${v[k]}`);
 const action=rv?button('complete:'+state.review,icon('check',15)+'Finish review','btn primary',`Finish review · PR #${rv.num} checkpoint moves to ${tip(v.head)}`)
 :pr?button('pr:'+prs.indexOf(pr),icon('reviews',15)+'PR #'+pr.num,'btn outline'):button('newpr:compare',icon('reviews',15)+'Create PR','btn outline',`Create PR · ${v.base} ← ${v.head}`);
 const next=()=>`<div class="bar slim topline diffnav">${ib('prevfile','left','Previous file','sm')}<span class="meta">${state.diff+1} of ${fs.length}</span>${ib('nextfile','right','Next file','sm')}<div class="grow"></div><span class="meta">${viewed}/${fs.length} viewed</span></div>`;
 return `<div class="stack grow comparewrap">
 <div class="bar comparehead">${rv?ib('pr:'+state.review,'back',`Back to PR #${rv.num}`,'sm'):''}<h1 class="not-small">${rv?`Reviewing #${rv.num}`:'Compare'}</h1>
 ${endpoint('base')}<span class="dir" title="base ← head">${icon('back',14)}</span>${endpoint('head')}${button('swap',icon('swap',14)+'<span class="not-small">Swap</span>','btn tight swapbtn','Swap base and head')}
 <div class="grow"></div>${action}</div>
 <div class="tabs tabline">${['Files','Commits'].map(k=>routeTab('comparetab:'+k,k+count(k==='Files'?fs.length:cs.length),v.tab===k)).join('')}
 <div class="grow"></div>${fs.length?stat(fs):''}${part&&fs.length?displayMode():''}</div>
 ${!cs.length?blank('No new commits',`${v.head} has no commits outside ${v.base}.`,button('swap','Swap base and head','btn outline'),'compare')
 :part?`<div class="splitview grow">
 <aside class="side fileside"><div class="bar slim"><h3 class="grow">Changed files</h3><span class="meta">${viewed}/${fs.length} viewed</span></div>
 <div class="scroll padlist">${fs.map((f,i)=>fileRow(f,i,'diff',i===state.diff,viewBox(i,f),true)).join('')}</div>
 <div class="row pad topline sidecta">${todo<0?`<span class="grow row meta">${icon('pass',14)}All files viewed</span>`:button('diff:'+todo,icon('eye',14)+(viewed?'Next unviewed file':'Review files'),'btn primary grow')}${ib('copyrange','copy',`Copy comparison · ${v.base}...${v.head}`,'outline')}</div></aside>
 ${diffPanel(fs[state.diff],'compare',next())}</div>`:
 `<div class="scroll loglist">${cs.map(c=>button('goto:'+c.hash,`${avatar(c.by)}<span class="grow ellipsis">${esc(c.msg)}<span class="meta block">${people[c.by][0]} · ${c.time} · ${plural(c.files.length,'file')}</span></span>${stat(c.files)} <code class="meta not-small">${c.hash}</code>${icon('right',14)}`,'logrow')).join('')}</div>`}
 </div>`;
}
function selectedEdit(){
 const {staged,unstaged,conflicts}=parts();
 return [...conflicts,...staged,...unstaged].find(f=>editKey(f)===state.edit)??conflicts[0]??staged[0]??unstaged[0];
}
const editKey=f=>`${f.conflict?'U':Number(f.staged)}|${f.path}`;
function commitLabel(t,s){
 if(s.conflicts.length)return 'Resolve conflicts to commit';
 if(!s.staged.length)return 'Stage files to commit';
 return t.op?'Commit and finish '+t.op.kind:'Commit '+plural(s.staged.length,'file');
}
function opBanner(t,s){
 const op=t.op, c=s.conflicts[0];
 const text=c?`Resolve ${plural(s.conflicts.length,'unmerged file')} to continue. Your other changes stay as they are.`:s.staged.length?'Conflicts resolved. Commit to finish.':'Nothing left to apply. Skip this commit to finish.';
 return `<div class="opbanner"><div class="row">${icon('warn',15)}<strong class="ellipsis grow">${opLabel(t)}</strong></div>
 <p class="meta">“${esc(op.msg)}” from ${esc(op.from)} onto ${esc(t.branch)}. ${text}</p>
 <div class="row">${c?button('resolve:'+c.path,'Resolve '+basename(c)+'…','btn outline'):!s.staged.length?button('skipop','Skip commit','btn outline'):''}${button('abortop','Abort '+op.kind+'…','btn tight')}</div></div>`;
}
function changesView(){
 const t=treeNow(), s=parts(), current=selectedEdit();
 state.edit=current?editKey(current):'';
 const section=(key,label)=>{
  const group=s[key], staged=key==='staged', conflict=key==='conflicts';
  if(conflict&&!group.length)return '';
  const tail=f=>conflict?button('resolve:'+f.path,'Resolve…','btn tight'):ib('togglefile:'+editKey(f),staged?'minus':'plus',(staged?'Unstage ':'Stage ')+basename(f),'sm',14);
  return `<div class="bar slim"><h3 class="grow${conflict?' red':''}">${label} ${count(group.length)}</h3>
  ${group.length&&!conflict?button('all:'+Number(!staged),staged?'Unstage all':'Stage all','btn tight'):''}</div>
  <div class="padlist">${group.map(f=>fileRow(f,editKey(f),'edit',state.edit===editKey(f),tail(f))).join('')||`<div class="meta nofiles">${staged?'No staged files':'No unstaged files'}</div>`}</div>`;
 };
 const ready=t.draft.trim()&&s.staged.length&&!s.conflicts.length;
 const tail=!current?'':current.conflict?`<div class="bar slim topline"><span class="meta red">Unmerged · choose a version to continue</span><div class="grow"></div>${button('resolve:'+current.path,'Resolve…','btn tight')}</div>`
 :`<div class="bar slim topline"><span class="meta">${current.staged?'Staged':'Unstaged'} · ${plural(chunks(current).length,'hunk')}</span><div class="grow"></div>${current.staged?'':button('discard','Discard changes…','btn tight')}</div>`;
 return `<div class="stack grow changeswrap">
 <div class="bar rule"><h1>Changes</h1>${chip(t.branch,'muted','branch')}<div class="grow"></div>${t.edits.length?stat(t.edits):''}${displayMode()}${button('stash',icon('stash',15)+'Stash','btn outline')}</div>
 <div class="splitview grow">
 <aside class="side fileside editlist">
 <div class="scroll">${t.op?opBanner(t,s):''}${section('conflicts','Unmerged')}${section('staged','Staged')}${section('unstaged','Unstaged')}</div>
 <div class="composer topline">
 <label class="space" for="summary"><strong>Commit message</strong><span id="chars" class="hint">${t.draft.length}/72</span></label>
 <input class="field" id="summary" value="${esc(t.draft)}" placeholder="Summarize these changes">
 <textarea class="field" id="description" placeholder="Description (optional)" aria-label="Commit description" rows="2">${esc(t.desc)}</textarea>
 <div class="commitaction"><button data-do="commit" id="submitcommit" ${ready?'':'disabled'} type="button" class="btn primary grow">${icon('commit',15)}<span class="ellipsis">${commitLabel(t,s)}</span><span class="keyhint">⌘ ↵</span></button>
 ${button('commitoptions',icon('down',15),'btn primary','Commit options')}</div>
 </div>
 </aside>${diffPanel(current,'changes',tail)}
 </div></div>`;
}

const filterTabs=(act,labels,selected)=>`<div class="tabs">${labels.map(k=>routeTab(act+':'+k,k,selected===k)).join('')}</div>`;
function worktreeView(){
 const q=state.workQuery.toLowerCase().trim(), visible=trees.filter(t=>!t.removed&&(state.group==='All projects'||projects[t.p].name===state.group));
 const filters={All:()=>true,Modified:t=>t.edits.length,Unpushed:t=>ahead(t)>0,Conflicts:t=>t.op,Clean:t=>!t.edits.length&&!t.op};
 const rows=visible.filter(t=>filters[state.filter](t)&&[projects[t.p].name,t.branch,t.folder,...t.edits.map(f=>f.path)].join(' ').toLowerCase().includes(q));
 const renderTree=t=>{
  const pr=activePR(t), here=state.t===t.id, sync=syncText(t), n=unmerged(t).length;
  const status=t.op?chip(n?plural(n,'conflict'):t.op.kind,'red','warn'):t.edits.length?`<span class="row">${pip('orange')}${t.edits.length}<span class="not-small">modified</span></span>`:`<span class="row meta">${icon('check',14)}<span class="not-small">Clean</span></span>`;
  return `<div class="treeRow${here?' current':''}">
   ${button('tree:'+t.id,`${icon('branch',15)}<span class="grow ellipsis">${esc(t.branch)}${here?`<span class="green currentTree">Current</span>`:''}<span class="block meta ellipsis">~/code/${esc(t.folder)}</span></span>`,'treeName','Focus '+t.branch)}
   ${button('changesfor:'+t.id,status,'treeStatus',(t.op?opLabel(t)+' · ':'')+'View changes for '+t.branch)}
   ${sync?button('syncfor:'+t.id,sync,'treeSync '+(tracked(t)?'green':'sky'),syncTitle(t)):`<span class="treeSync meta" title="In sync with origin/${esc(t.branch)}">${icon('check',13)}<span class="not-small">Up to date</span></span>`}
   <div class="treePR">${pr?prBadge(pr):'<span class="meta not-small">—</span>'}</div>
   <span class="when">${t.time}</span>
   <div class="row treeAct">${ib('target:'+t.id,'terminal','Open '+t.folder+' in…','not-small sm',15)}${ib('treemenu:'+t.id,'ellipsis','Manage '+t.branch,'sm')}</div>
  </div>`;
 };
 const groups=projects.map((p,i)=>{
  const group=rows.filter(t=>t.p===i);
  return group.length?`<div class="treegroup"><h3 class="row">${monogram(i)}${p.name}<span class="meta">${plural(group.length,'worktree')}</span></h3>${group.map(renderTree).join('')}</div>`:'';
 }).join('');
 return `<div class="stack grow workpage">
 <div class="bar"><h1>Worktrees</h1>${select('treeProject',['All projects',...projects.map(p=>p.name)],state.group,'Filter by project')}<div class="grow"></div>
 ${ib('worksearch','search','Search worktrees','only-small sm')}${button('newtree',icon('plus',15)+'<span class="not-small">New worktree</span>','btn outline newtreebtn','New worktree')}
 </div>
 <div class="space tabs worktabs">${Object.keys(filters).map(k=>routeTab('filter:'+k,k+(k==='All'?count(visible.length):''),state.filter===k)).join('')}
 <div class="grow"></div><div class="not-small">${search('workSearch','Branch, project or file…',state.workQuery)}</div></div>
 ${state.workSearch?`<div class="only-small workSearchBox">${search('smallWorkSearch','Branch, project or file…',state.workQuery)}</div>`:''}
 <div class="scroll treeRows">${groups?`<div class="treeRow columnNames"><span>Branch & folder</span><span>Changes</span><span>Upstream</span><span>Pull request</span><span>Last commit</span><span></span></div>${groups}`:blank('No matching worktrees','Try another project, filter or file name.',button('clearfilter','Clear filters','btn outline'),'search')}</div>
 </div>`;
}
const prClass=p=>({ready:'green',approved:'green',failed:'red',pending:'orange'})[p.status];
const prLabel=p=>({ready:'Ready for review',approved:'Approved',failed:'Checks failed',pending:'Checks running'})[p.status];
function reviewView(){
 const visible=prs.filter(p=>state.prFilter==='All'||(state.prFilter==='Unread'?unseen(p).length:state.prFilter==='Mine'?p.author===0:p.status==='failed'));
 const pr=visible.includes(prs[state.pr])?prs[state.pr]:visible[0];
 state.pr=pr?prs.indexOf(pr):state.pr;
 const list=visible.map(p=>{
   const n=unseen(p).length;
   return button('selectpr:'+prs.indexOf(p),`<span class="${prClass(p)}">${icon('reviews',16)}</span><span class="stack grow">
    <span class="space"><span class="meta ellipsis">${projects[p.p].name} #${p.num}</span>${n?chip(n+' new','sky'):icon('check',13)}</span>
    <strong>${esc(p.title)}</strong><span class="meta ellipsis">${esc(p.base)} ← ${esc(p.branch)}</span>
   </span>`,'reviewrow'+(p===pr?' selected':''));
 }).join('');
 const detail=()=>{
  const p=projects[pr.p], remaining=unseen(pr), local=unpushed(pr);
  const sync=local.length&&trees.find(w=>!w.removed&&w.p===pr.p&&w.branch===pr.branch);
  const hasIssue=pr.status==='failed', waiting=pr.status==='pending';
  const checks=[['Typecheck','23s'],['Unit tests','1m 18s'],['macOS','2m 41s']];
  const checkLabel=hasIssue?'1 check failed':waiting?'1 check running':'All checks passed';
  return `<article class="grow stack reviewDetail" data-sub="pull-request">
   <div class="scroll">
    <div class="space"><div class="row muted">${ib('back-list','back','Back to pull requests','only-small sm')}${icon('github',17)}${p.name} <span class="meta">#${pr.num}</span></div>
    ${button('externalpr',`Open PR ${icon('open',14)}`,'btn outline')}</div>
    <h1>${esc(pr.title)}</h1>
    <div class="row wrap">${avatar(pr.author)}<span class="muted">${people[pr.author][0]}</span><span class="row prdir" title="base ← head">${chip(pr.base,'muted','branch')}${icon('back',13)}${chip(pr.branch,'sky','branch')}</span></div>
    <div class="checksummary">
      ${button('checks',`<span class="${prClass(pr)}">${icon(hasIssue?'warn':waiting?'clock':'pass',16)}</span><span class="grow">${checkLabel}</span>`+icon(state.checks?'down':'right',14),'checkbutton')}
      ${state.checks?checks.map(([label,time],i)=>`<div class="checkrow">${icon((i===1&&hasIssue)?'warn':(i===2&&waiting)?'clock':'pass',14)}<span class="grow">${label}</span><span class="meta">${i===1&&hasIssue?'Failed':i===2&&waiting?'Running':time}</span></div>`).join(''):''}
      ${hasIssue&&state.checks?button('retrychecks','Re-run failed check','btn outline'):''}
      <div class="row approval">${icon('eye',16)}${pr.status==='approved'?'Approved by Mira Shah':'Awaiting review'}</div>
    </div>
    <div class="space since"><h2>Since last review</h2>${stat(changedFiles(remaining))}</div>
    <div class="meta row checkpoint">${icon('pinmark',14)}PR checkpoint <code>${pr.reviewed}</code> · ${plural(remaining.length,'new commit')} on origin/${esc(pr.branch)}</div>
    ${remaining.length?remaining.map(c=>button('reviewcommit:'+c.hash,`${icon('commit',15)}${nameTag(c.msg)}<span class="grow"></span><code class="meta">${c.hash}</code><span class="when">${c.time}</span>`,'reviewcommit')).join(''):blank('All caught up','No new published commits since this checkpoint.','','pass')}
    ${local.length?`<div class="localnote">${icon('push',14)}<span class="grow">${plural(local.length,'local commit')} on ${esc(pr.branch)} ${local.length===1?'is':'are'}n’t in this PR until pushed</span>${sync?button('syncfor:'+sync.id,'Push','btn tight'):''}</div>`:''}
   </div>
   <div class="bar topline reviewActions">
   ${button('comparepr','All changes','btn outline')}<div class="grow"></div>
   ${remaining.length?button('since:'+state.pr,`Review ${remaining.length} new`+icon('arrow',15),'btn primary'):button('moveback:'+state.pr,'Move checkpoint back…','btn outline')}
   </div>
  </article>`;
 };
 return `<div class="splitview grow reviewwrap">
 <aside class="side reviewSide">
  <div class="bar"><h2>Pull requests</h2>${button('newpr',icon('plus',14)+'New PR','btn outline')}</div>
  ${filterTabs('prfilter',['All','Unread','Mine','Failed'],state.prFilter)}
  <div class="scroll">${list||blank('No pull requests here','',button('prfilter:All','Show all','btn outline'),'reviews')}</div>
 </aside>${pr?detail():blank('No matching pull requests','','','reviews')}</div>`;
}
const toggleSetting=(key,title,info)=>`<div class="setrow"><span class="stack grow"><b>${title}</b><span class="meta">${info}</span></span>${button('toggle:'+key,'<i></i>','switch',title,`role="switch" aria-checked="${state[key]}"`)}</div>`;
function settingsView(){
 const selected=state.theme;
 return `<div class="stack grow"><div class="bar rule">${ib('back','back','Back')}<h1>Settings</h1><span class="meta">This preview</span></div>
 <div class="scroll"><div class="settings">
 <h2>Appearance</h2><div class="themes">${['Obsidian','Midnight','Onyx','Carbon','Terminal','Paper'].map((theme,i)=>{
  const [bg,ink]=[['#101113','#9cdeb9'],['#171928','#b1bcff'],['#08090c','#64d2e7'],['#151310','#efc379'],['#07140c','#8ee985'],['#f2f6f4','#097f6c']][i];
  return button('theme:'+theme.toLowerCase(),`<span class="swatch" style="background:${bg};color:${ink}">${icon('graph',20)}<span><i></i><i></i></span></span>${theme}`,'theme'+(theme.toLowerCase()===selected?' chosen':''));
 }).join('')}</div>
 <h2>Workspace</h2>
 ${toggleSetting('pin','Keep popover open','Stay visible when another app gets focus.')}
 ${toggleSetting('auto','Auto-fetch','Check for remote changes every 15 minutes.')}
 ${toggleSetting('confirm','Confirm changes','Ask before removing a clean worktree.')}
 <div class="setrow"><b>Open worktrees in</b>${select('editor',['VS Code','Terminal','Finder','Cursor','Zed'],state.editor,'Preferred app')}</div>
 <div class="setrow"><span>Command palette</span><kbd>⌘ K</kbd></div>
 <h2>Preview states</h2>
 <div class="row wrap">${button('go:empty','First launch','btn outline')}${button('demoerror','Fetch error','btn outline')}${button('reset','Reset demo','btn outline')}</div>
 </div></div></div>`;
}
function emptyView(){
 return `<main class="stack grow" data-view="empty"><div class="bar rule">${icon('graph',18)}<h1>Branch Visualizer</h1></div>${blank('Add your first repository','Select a local Git working folder to explore its branches and commits.',button('go:history','Open sample project','btn primary'),'branch')}</main>`;
}


let timer, lastFocus, modal, seq=100;
function notify(message){
 const toast=$('#toast');
 toast.hidden=false;toast.textContent=message;
 clearTimeout(timer);timer=setTimeout(()=>toast.hidden=true,2600);
}
function dismiss(){
 const was=layer.firstChild;
 layer.replaceChildren(); modal=null;
 if(was&&lastFocus?.isConnected)lastFocus.focus({preventScroll:true});
 shell.inert=false;
}
function dialog(title,body,kind='',wide=false){
 if(!layer.firstChild)lastFocus=document.activeElement;
 modal=kind;shell.inert=true;
 layer.innerHTML=`<div class="overlay"><section role="dialog" aria-modal="true" aria-labelledby="dialogTitle" class="dialog ${wide?'big':''}">
 <div class="bar rule"><h2 id="dialogTitle" class="ellipsis">${esc(title)}</h2>${ib('dismiss','x','Close','sm')}</div>
 <div class="dialogbody scroll">${body}</div>
 </section></div>`;
 ($('input:not([type=checkbox])',layer)??$('button:not([data-do=dismiss])',layer)??$('button',layer))?.focus({preventScroll:true});
}
const choice=(act,label,glyph='',aside='',cls='')=>button(act,(glyph?icon(glyph,15):'')+`<span class="ellipsis grow">${esc(label)}</span>`+(aside?`<span class="meta">${esc(aside)}</span>`:''),'choice '+cls,label);
const actions=(act,title,cls='primary')=>`<div class="actions">${button('dismiss','Cancel','btn')}${button(act,title,'btn '+cls)}</div>`;
const line='<div class="menuLine"></div>';
const field=(label,id,value='',placeholder='')=>`<label class="formLabel">${esc(label)}<input class="field" id="${id}" value="${esc(value)}" placeholder="${esc(placeholder)}" required></label>`;
const form=(html,act,title)=>`<form class="form" data-form="${act}">${html}<p class="red" role="alert" id="formError" hidden></p><div class="actions">${button('dismiss','Cancel')}<button class="btn primary" type="submit">${title}</button></div></form>`;
const confirmAction=(title,explain,act,verb,danger=false)=>dialog(title,`<div class="pad"><p class="muted">${esc(explain)}</p>${actions(act,verb,danger?'danger':'primary')}</div>`);
function menu(anchor,items){
 if(!anchor?.isConnected||layer.contains(anchor))return dialog('Choose an action',items);
 lastFocus=anchor; modal='menu';
 layer.innerHTML=`<div class="overlay clear"><div class="menu" role="group" aria-label="Actions">${items}</div></div>`;
 const box=$('.menu'), r=anchor.getBoundingClientRect(), w=win.getBoundingClientRect();
 const left=Math.max(6,Math.min(w.width-box.offsetWidth-9,r.left-w.left));
 let top=r.bottom-w.top+5;
 if(top+box.offsetHeight>w.height-9)top=Math.max(6,r.top-w.top-box.offsetHeight-5);
 box.style.left=left+'px';box.style.top=top+'px';
 $('button',box)?.focus({preventScroll:true});
}
function moveTo(id) {
 if(id===state.t)return;
 state.t=id;state.last[treeNow().p]=id;
 Object.assign(state,{edit:'',diff:0,review:null,narrowDetail:false,searchOpen:false});
}
function go(view,detail=false){
 dismiss();
 if(view==='settings'&&state.view!=='settings')state.oldPath=state.view;
 state.view=view;state.narrowDetail=detail;
 if(view!=='compare')state.review=null;
 if(!embed&&location.hash!=='#/'+view)location.hash='/'+view;
 render();
}
// review = index of the PR being reviewed; any other compare clears it so no stale review state lingers.
function compare(base,head,review=null,tab='Files'){
 Object.assign(ctx(),{base,head,tab});state.review=typeof review==='number'?review:null;state.diff=0;go('compare');
}
function focusHash(hash){
 Object.assign(ctx(),{hash,closed:false,query:'',ref:'',scroll:0});
 state.searchOpen=false;go('history',true);
 $('.commitrow.selected')?.scrollIntoView({block:'nearest'});
}
function useTree(id,target=''){
 const t=trees[id];
 if(!t||t.removed)return notify('That worktree is no longer available.');
 moveTo(id);go(target||'history');
}
function branchMenu(anchor,n){
 const p=project(), local=localName(n), tag=refType(n)==='tag';
 const t=!tag&&trees.find(t=>t.p===treeNow().p&&t.branch===local&&!t.removed);
 const base=n==='main'?treeNow().branch:'main';
 const make=tag?'New worktree from tag…':refType(n)==='remote'&&!Object.hasOwn(p.refs,local)?'Track in new worktree…':'Create worktree…';
 menu(anchor,choice('focus:'+n,'View history','history')+
 choice('branchcompare:'+n,'Compare with '+base,'compare')+
 (t?choice('tree:'+t.id,'Focus worktree','worktrees',t.folder)+choice('target:'+t.id,'Open in…','terminal'):choice('newtree:'+n,make,'worktrees'))+
 choice('newbranch:'+n,'New branch from here…','branch')+line+choice('copy:'+n,'Copy name','copy'));
}
function compareMenu(k){
 const p=project();
 const list=Object.keys(p.refs).map(n=>choice('choose:'+k+'|'+n,n,refType(n)==='tag'?'tag':'branch',p.refs[n])).join('');
 dialog(k==='base'?'Choose base':'Choose head',`<div class="choices">${list}${line}<h3>Recent commits</h3>${p.commits.map(c=>choice('choose:'+k+'|'+c.hash,c.msg,'commit',c.hash)).join('')}</div>`);
}
function showCommitMenu(hash,anchor){
 const c=getCommit(hash), {pr,branch}=checkpointTarget(c);
 const mark=pr?choice(`prmark:${prs.indexOf(pr)}|${hash}`,`Set PR #${pr.num} checkpoint here`,'pinmark','','setpoint')
  :branch?choice(`localmark:${branch}|${hash}`,`Set local checkpoint on ${branch}`,'pinmark','','setpoint'):'';
 menu(anchor,choice('copy:'+hash,'Copy commit hash','copy')+choice('message:'+hash,'Copy commit message','copy')+line+
  mark+choice('from:'+hash,'Compare to current branch','compare')+choice('newbranch:'+hash,'New branch here…','branch')+choice('contains:'+hash,'Branches and tags','tag',plural(Object.keys(project().refs).filter(n=>history(n).includes(c)).length,'ref')));
}
function showPalette(query=''){
 const q=query.toLowerCase().trim();
 const entries=[
  ...Object.entries(views).map(([id,[g,label]])=>['go:'+id,label,g,'View']),
  ['newtree','Create worktree','worktrees','Action'],['newbranch','New branch','branch','Action'],['newpr','Create pull request','reviews','Action'],
  ['stash','Manage stashes','stash','Action'],['cleanup','Clean up branches','bin','Action'],['settings','Settings','settings','View'],
  ['fetch','Fetch all remotes','fetch','Sync'],['push','Push branch','push','Sync'],
  ...projects.map((p,i)=>['project:'+i,p.name,'folder','Project']),
  ...trees.filter(t=>!t.removed).map(t=>['tree:'+t.id,t.branch,'worktrees',projects[t.p].name]),
  ...Object.keys(project().refs).map(r=>['focus:'+r,r,'branch','History']),
  ...project().commits.map(c=>['goto:'+c.hash,c.msg,'commit',c.hash])
 ].filter(([_,label,glyph,extra])=>[label,extra].join(' ').toLowerCase().includes(q));
 const html=entries.map(([act,label,glyph,aside],i)=>choice(act,label,glyph,aside,i===0?'on':'')).join('');
 state.palette=0;$('#results').innerHTML=html||blank('No matches','Try a project, action or commit.','','search');
}
function openPalette(){
 dialog('Jump to…',`<div class="palette">${search('query','Search actions, projects, branches, commits…')}<div id="results"></div></div>`,'palette');
 showPalette();
}
function editStaging(key,index){
 if(key.startsWith('U|'))return commands.resolve(key.slice(2));
 const {staged,unstaged}=parts(),f=[...staged,...unstaged].find(x=>editKey(x)===key);
 if(!f)return;
 const item=f.original;
 item.flags??=chunks(item).map(()=>item.staged);
 for(const k of index===undefined?f.ids:[index])item.flags[k]=!f.staged;
 state.edit=Number(!f.staged)+'|'+f.path;
 render();notify(`${index===undefined?basename(f):'Hunk'} ${f.staged?'unstaged':'staged'}`);
}
// Every stash route (footer, Changes, commit menu, palette) lands here, so this one guard covers them.
function stashPanel(){
 const t=treeNow();
 if(t.op){
  const u=unmerged(t);
  return dialog('Can’t stash during a '+t.op.kind,`<div class="pad"><p class="muted">${esc(opLabel(t))} on ${esc(t.branch)}${u.length?` has ${plural(u.length,'unmerged file')} (${esc(u.map(f=>f.path).join(', '))})`:''}. Stashing now would drop the ${t.op.kind} in progress. Finish it in Changes, or abort it first.</p>
  <div class="actions">${button('abortop','Abort '+t.op.kind+'…','btn')}${button('go:changes','Open Changes','btn primary')}</div></div>`);
 }
 dialog('Stashes · '+t.branch,`<div class="pad">
 ${t.edits.length?form(field('Stash name','stashName','Work in progress on '+t.branch),'savestash','Stash '+plural(t.edits.length,'file')):'<p class="meta">Working tree clean</p>'}
 ${t.stashes.map((s,i)=>`<div class="saved"><strong>${esc(s.message)}</strong><p class="meta">${plural(s.edits.length,'file')} · ${esc(s.edits.map(basename).join(', '))}</p>
 <div class="row">${button('applystash:'+i,'Restore','btn outline')}${button('inspectstash:'+i,'Inspect')}${ib('dropstash:'+i,'bin','Delete stash','sm')}</div></div>`).join('')||'<p class="blank">No saved changes</p>'}
 </div>`);
}
function pushCommit(withPush=false){
 const t=treeNow(), {staged,unstaged,conflicts}=parts();
 if(conflicts.length)return notify(`Resolve ${conflicts.map(basename).join(', ')} before committing.`);
 if(!staged.length||!t.draft.trim())return notify('Stage a file and enter a message first.');
 const p=project(), hash=(0x901fcde+seq++).toString(16), op=t.op;
 const c={hash,msg:t.draft.trim(),time:'now',by:0,parents:[p.refs[t.branch]],files:staged,body:t.desc.trim()};
 p.commits.unshift(c);p.refs[t.branch]=hash;
 if(withPush)p.refs['origin/'+t.branch]=hash;
 t.edits=unstaged.map(f=>({...f,flags:undefined,original:undefined,ids:undefined,fromOp:undefined}));
 Object.assign(t,{draft:'',desc:'',time:'now',op:null});state.edit='';
 focusHash(hash);notify((op?`Finished ${op.kind} · `:'')+(withPush?'Committed and pushed':'Committed')+' · '+hash+' · Preview');
}
// Checkpoints: a PR's (published commits only) or a local one per branch. Moving either backwards asks first.
function setCheckpoint(kind,key,hash,force){
 const pr=kind==='pr'&&prs[key], p=pr?projects[pr.p]:project();
 const label=pr?`PR #${pr.num} checkpoint`:`Local checkpoint on ${key}`;
 const allowed=pr?history(prHead(pr),p).some(c=>c.hash===hash)||hash===tip(prBase(pr),p):history(key,p).some(c=>c.hash===hash);
 if(!allowed)return notify(pr?`${hash} isn’t published in PR #${pr.num}. Push it first.`:`${hash} isn’t on ${key}.`);
 const cur=pr?pr.reviewed:p.local?.[key];
 // A reset points at the base tip. Its own commits never count as reopened PR work.
 const scope=pr?new Set(prCommits(pr)):null;
 const back=cur&&cur!==hash&&range(hash,cur,p).filter(c=>!scope||scope.has(c)).length;
 if(back&&!force)return confirmAction(`Move ${label} back?`,`${label} moves from ${cur} back to ${hash}. ${plural(back,'commit')} will show as new again.`,`${kind}mark:${key}|${hash}|1`,'Move back');
 if(pr){pr.reviewed=hash;Object.assign(state,{pr:+key,prFilter:'All',review:null})}else (p.local??={})[key]=hash;
 if(pr&&state.view==='compare')go('reviews',true);else{dismiss();render()}
 notify(`${label} set to ${hash}`);
}
function focusInput(id) {
 const el=$('#'+id);
 if(el){el.focus({preventScroll:true});el.setSelectionRange?.(el.value.length,el.value.length)}
}
const uniqueFolder=name=>{
 const stem=project().mono.toLowerCase()+'-'+name.replace(/[^a-z0-9_.-]/gi,'-');
 let f=stem,n=2;while(trees.some(w=>!w.removed&&w.folder===f))f=stem+'-'+n++;
 return f;
};
// From a branch: check it out (local), track it (origin/* only), or branch off it. Without one: new branch.
function newTree(from='',mode=''){
 const p=project(), local=localName(from), branchy=from&&Object.hasOwn(p.refs,from)&&refType(from)!=='tag';
 const inUse=branchy&&trees.find(w=>!w.removed&&w.p===treeNow().p&&w.branch===local);
 if(inUse&&mode!=='new')return dialog('Already open in a worktree',`<div class="pad"><p class="muted">${esc(local)} is checked out in ~/code/${esc(inUse.folder)}. A branch can be open in only one worktree.</p><div class="actions">${button('newtree:'+from+'|new','New branch from…','btn outline')}${button('tree:'+inUse.id,'Focus worktree','btn primary')}</div></div>`);
 const hasLocal=refType(local)==='local'&&Object.hasOwn(p.refs,local);
 mode||=!branchy?'new':hasLocal?'checkout':'track';
 const base=from||treeNow().branch, refs=Object.keys(p.refs);
 const other=branchy?button('newtree:'+from+'|'+(mode==='new'?'':'new'),mode==='new'?(hasLocal?`Check out ${local} instead`:`Track ${from} instead`):`New branch from ${from}…`,'btn tight linkbtn'):'';
 const intro={checkout:`Check out the existing branch <b>${esc(local)}</b> in a new folder. No branch is created.`,track:`Create <b>${esc(local)}</b> tracking <b>${esc(from)}</b>, then check it out in a new folder.`}[mode];
 const body=mode==='new'?`<label class="formLabel">Start from${select('originRef',[...new Set([base,...refs])],base,'Start from')}</label>`+field('New branch','branchName','','feat/shortcuts')+field('Folder inside ~/code','treeFolder','','bv-shortcuts')
  :`<p class="muted">${intro}</p>`+field('Folder inside ~/code','treeFolder',uniqueFolder(local.split('/').pop()));
 dialog(mode==='new'?'New worktree':mode==='track'?'Track '+from:'Check out '+local,`<div class="pad">${form(`<input type="hidden" id="treeMode" value="${mode}"><input type="hidden" id="treeRef" value="${esc(from)}">`+body+
 `<div class="treehint"><span class="meta">The preview creates a sample folder only.</span>${other}</div>`,'createtree',mode==='new'?'Create worktree':mode==='track'?'Track and create worktree':'Check out in worktree')}</div>`);
}
// What creating this PR would do; the submit label states any publish or push.
function prPlan(base,head){
 const p=project(), t={p:treeNow().p,branch:head};
 if(!base||!head||base===head)return {error:'Choose two different branches.'};
 if(!p.refs['origin/'+base])return {error:`${base} isn’t on origin yet. Publish it before using it as a base.`};
 const n=range('origin/'+base,head).length;
 if(!n)return {error:`${head} has no commits outside origin/${base}.`};
 if(!tracked(t))return {note:`${head} isn’t on origin yet. Creating the PR publishes it with ${plural(n,'commit')}.`,label:'Publish and create PR'};
 const a=ahead(t);
 return a?{note:`Pushes ${plural(a,'local commit')} to origin/${head} first, so the PR includes them.`,label:'Push and create PR'}:{note:`Opens with origin/${head} as published.`,label:'Create PR'};
}
function refreshPrForm(){
 const plan=prPlan($('#prbase').value,$('#prhead').value), e=$('#formError');
 $('#prnote').textContent=plan.note??'';e.textContent=plan.error??'';e.hidden=!plan.error;
 $('[type=submit]',layer).textContent=plan.label??'Create PR';
}
function requestPr(source=''){
 const t=treeNow(), p=project(), locals=Object.keys(p.refs).filter(r=>refType(r)==='local');
 const open=r=>prs.find(x=>x.p===t.p&&x.branch===r);
 let base='main', head;
 if(source==='compare'){
  const v=ctx(), what=r=>refType(r)==='tag'?'a tag':!Object.hasOwn(p.refs,r)?'a commit':!locals.includes(localName(r))?'only on origin':'';
  const bad=[['base',v.base],['head',v.head]].filter(([,r])=>what(r));
  if(bad.length)return dialog('Pull requests need two branches',`<div class="pad"><p class="muted">${bad.map(([k,r])=>`The ${k} <code>${esc(r)}</code> is ${what(r)}.`).join(' ')} Pick a local branch for each end.</p><div class="actions">${button('dismiss','Cancel')}${bad.map(([k])=>button('endpoint:'+k,'Choose '+k,'btn outline')).join('')}</div></div>`);
  base=localName(v.base);head=localName(v.head);
  if(open(head))return commands.pr(prs.indexOf(open(head)));
 }else{
  const free=locals.filter(r=>r!=='main'&&!open(r));
  if(!free.length)return dialog('Create pull request',blank('No available branches','Each local feature branch already has a pull request.',button('newbranch','New branch','btn outline'),'reviews'));
  head=free.includes(t.branch)?t.branch:free[0];
 }
 const heads=[...new Set([head,...locals.filter(r=>!open(r))])];
 dialog('New pull request',`<div class="pad">${form(`<div class="prdirection"><label class="formLabel">Base${select('prbase',locals,base,'Base branch')}</label><span class="dir" title="base ← head">${icon('back',15)}</span><label class="formLabel">Head${select('prhead',heads,head,'Head branch')}</label></div>`+
 field('Title','prtitle',getCommit(head).msg)+`<label class="formLabel">Description<textarea class="field" id="prbody" rows="3" placeholder="What changed?"></textarea></label><p class="meta" id="prnote"></p>`,'createpr','Create PR')}</div>`);
 refreshPrForm();
}
function deepLink(pr){
 const matching=trees.find(t=>!t.removed&&t.p===pr.p&&t.branch===pr.branch);
 moveTo(matching?.id??state.last[pr.p]);
}
function showOpen(id,relative=''){
 const t=trees[id];
 dialog('Open in…',`<div class="choices"><p class="meta ellipsis">~/code/${esc(t.folder)}${relative?'/'+esc(relative):''}</p>${[...new Set([state.editor,'VS Code','Terminal','Finder','Cursor','Zed'])].map(app=>choice('launch:'+app,app,app==='Terminal'?'terminal':app==='Finder'?'folder':'code',app===state.editor?'Default':'')).join('')}</div>`);
}


const commands={
 go:v=>go(v), dismiss, back:()=>go(state.oldPath),settings:()=>go(state.view==='settings'?state.oldPath:'settings'),
 size:i=>{state.compact=!!Number(i);state.narrowDetail=false;render()},
 reset:()=>location.reload(),
 project:i=>useTree(state.last[+i]),
 projects:()=>dialog('All projects',`<div class="choices">${projects.map((p,i)=>`<div class="row">${button('project:'+i,monogram(i)+nameTag(p.name),'choice grow')}${button('railpin:'+i,state.pinned[i]?'Unpin':'Pin','btn tight')}</div>`).join('')}${line}${choice('go:empty','Add repository…','plus')}</div>`),
 railpin:i=>{state.pinned[i]=!state.pinned[i];render();commands.projects()},
 palette:openPalette,
 switch:()=>dialog('Focus worktree',`<div class="choices">${trees.filter(t=>t.p===treeNow().p&&!t.removed).map(t=>choice('tree:'+t.id,t.branch,'branch',t===treeNow()?'Focused':t.folder)).join('')}${line}${choice('newtree','New worktree…','plus')}${choice('go:worktrees','All projects','worktrees')}</div>`),
 open:()=>showOpen(state.t),target:i=>showOpen(+i),openfile:()=>showOpen(state.t,fileAt()?.path),
 launch:app=>{dismiss();notify('Preview only · Open in '+app)},
 fetch:()=>{
   dismiss();state.fetch='now';render();notify('Fetching remote branches…');
   setTimeout(()=>{state.fetch='just now';render();notify('Sample remotes are up to date')},650);
 },
 pull:()=>{dismiss();const t=treeNow();notify(t.op?`Finish or abort the ${t.op.kind} before pulling.`:'Preview · '+t.branch+' is up to date')},
 push:()=>commands.syncfor(state.t),
 more:(_,el)=>menu(el,choice('switch',treeNow().branch,'branch')+choice('open','Open in…','terminal')+choice('stash','Stashes','stash')+choice('fetch','Fetch','fetch')+choice('pull','Pull','pull')+choice('push','Push','push')+choice('pin',state.pin?'Unpin popover':'Keep popover open','pin')+choice('settings','Settings','settings')),
 pin:()=>{state.pin=!state.pin;dismiss();render();notify(state.pin?'Preview pinned':'Preview unpinned')},
 outgoing:()=>compare('origin/'+treeNow().branch,treeNow().branch,false,'Commits'),
 copy:s=>{dismiss();if(navigator.clipboard?.writeText)navigator.clipboard.writeText(s).then(()=>notify('Copied '+s),()=>notify('Copy unavailable here'));else notify(s)},
 search:()=>{state.searchOpen=true;render();focusInput('historySearch')},
 clearsearch:()=>{state.searchOpen=false;Object.assign(ctx(),{query:'',scroll:0});render()},
 historyfilter:(_,el)=>menu(el,choice('preset:author:Daksh','My commits','history')+choice('preset:file:review','Review files','file')+choice('preset:since:2026-12-12','Today','clock')+choice('focus:','All branches','branch')),
 preset:s=>{dismiss();ctx().query=s;ctx().scroll=0;commands.search()},
 side:()=>{
  if(win.clientWidth>960){state.hideSide=!state.hideSide;render()}
  else dialog('Branches',`<div class="choices">${choice('focus:','All branches','graph')}${Object.keys(project().refs).map(n=>`<div class="row">${choice('focus:'+n,n,refType(n)==='tag'?'tag':'branch','', 'grow')}${ib('branchmenu:'+n,'ellipsis','Actions for '+n,'sm')}</div>`).join('')}${line}${choice('newbranch','New branch…','plus')}${choice('cleanup','Branch cleanup','filter')}</div>`);
 },
 focus:n=>{const c=getCommit(n||treeNow().branch);Object.assign(ctx(),{ref:n,query:'',scroll:0,hash:c?.hash,closed:false});state.searchOpen=false;go('history')},
 fold:k=>{state.collapsed.has(k)?state.collapsed.delete(k):state.collapsed.add(k); render()},
 branchmenu:(n,el)=>branchMenu(el,n),
 branchcompare:n=>compare(n==='main'?treeNow().branch:'main',n),
 pick:h=>{const v=ctx();v.closed=v.hash===h&&!v.closed&&win.clientWidth>780;v.hash=h;state.narrowDetail=true;render()},
 'close-detail':()=>{state.narrowDetail=false;ctx().closed=true;render()},
 'back-list':()=>{state.narrowDetail=false;render()},
 goto:focusHash,
 commitmenu:(hash,el)=>showCommitMenu(hash,el),
 from:hash=>compare(hash,treeNow().branch),
 message:h=>commands.copy(getCommit(h).msg),
 contains:h=>dialog('Contains '+h,`<div class="choices">${Object.keys(project().refs).filter(n=>history(n).includes(getCommit(h))).map(n=>choice('focus:'+n,n,refType(n)==='tag'?'tag':'branch')).join('')||'<div class="blank">No matching references</div>'}</div>`),
 commitdiff:i=>{
   const c=getCommit(ctx().hash),f=c.files[i];
   dialog(f.path,`<div class="bar slim space">${stat([f])}${button('historyof:'+f.path,icon('history',14)+'File history')}</div>${diffLines(f,{mode:'unified'})}`,'diff',true);
 },
 historyof:path=>{
   const cs=project().commits.filter(c=>c.files.some(f=>f.path===path));
   dialog('History · '+path,`<div class="choices">${cs.map(c=>choice('goto:'+c.hash,c.msg,'commit',c.hash)).join('')||blank('No committed versions','This file is new.','','file')}</div>`);
 },
 filehistory:()=>commands.historyof(fileAt().path),
 newbranch:n=>dialog('New branch',`<div class="pad">${form(field('Branch name','branchName','','feat/keyboard')+`<label class="formLabel">Start from${select('originRef',[...new Set([n||treeNow().branch,...Object.keys(project().refs)])],n||treeNow().branch,'Start from')}</label>`,'createbranch','Create branch')}</div>`),
 cleanup:()=>{
  const eligible=Object.keys(project().refs).filter(n=>n!=='main'&&refType(n)==='local'&&!trees.some(t=>t.p===treeNow().p&&t.branch===n&&!t.removed)&&history('main').includes(getCommit(n)));
  dialog('Branch cleanup',`<div class="pad"><p class="meta">Merged into main and unused by open worktrees.</p>${eligible.map(n=>`<div class="saved space">${nameTag(n)}${n==='fix/watch-events'?chip('Upstream gone','orange'):''}${ib('deletebranch:'+n,'bin','Delete '+n)}</div>`).join('')||blank('No branches to clean up','','','pass')}</div>`);
 },
 deletebranch:n=>confirmAction('Delete '+n+'?','Only this sample local branch will be removed.','reallydelete:'+n,'Delete branch',true),
 reallydelete:n=>{delete project().refs[n]; if(ctx().ref===n)ctx().ref=''; go('history');notify('Removed '+n)},
 endpoint:compareMenu,
 choose:s=>{const [k,n]=s.split('|');ctx()[k]=n;compare(ctx().base,ctx().head)},
 swap:()=>compare(ctx().head,ctx().base,false,ctx().tab),
 comparetab:v=>{ctx().tab=v;state.narrowDetail=false;render()},
 diff:i=>{state.diff=+i;state.narrowDetail=true;render()},
 mode:s=>{state.mode=s;render()},
 viewed:i=>{const k=viewedKey(compareData().fs[+i]);state.viewed.has(k)?state.viewed.delete(k):state.viewed.add(k);render()},
 prevfile:()=>commands.diff((state.diff||compareData().fs.length)-1),
 nextfile:()=>commands.diff((state.diff+1)%compareData().fs.length),
 copyrange:()=>commands.copy(ctx().base+'...'+ctx().head),
 edit:key=>{state.edit=key;state.narrowDetail=true;render()},
 togglefile:key=>editStaging(key), stagefile:()=>editStaging(state.edit),hunk:i=>editStaging(state.edit,+i),
 all:i=>{
  const t=treeNow(),u=unmerged(t);
  for(const f of t.edits)if(!f.conflict){f.staged=!!Number(i);delete f.flags}
  state.edit='';render();if(u.length&&+i)notify(`Staged other files · ${u.map(basename).join(', ')} still needs a resolution`);
 },
 discard:()=>selectedEdit()?.conflict?commands.resolve(selectedEdit().path):confirmAction('Discard unstaged changes?',selectedEdit().path+' will lose its unstaged sample edits.','discardnow','Discard',true),
 discardnow:()=>{
  const t=treeNow(),f=selectedEdit(), retained=parts().staged.find(x=>x.path===f.path);
  t.edits=t.edits.filter(x=>x!==f.original);
  if(retained)t.edits.push({...retained,original:undefined,ids:undefined});
  state.edit=''; go('changes'); notify('Unstaged changes discarded');
 },
 resolve:path=>{
  const t=treeNow(),f=t.edits.find(x=>x.conflict&&x.path===path);
  if(!f)return;
  dialog('Resolve '+basename(f),`<div class="choices"><p class="meta">${esc(opLabel(t))} · keep one version of ${esc(f.path)}. The result is staged.</p>
  ${choice('resolveas:ours|'+path,'Keep current · '+t.branch,'branch','ours')}<pre class="pick">${esc(f.ours.trim())}</pre>
  ${choice('resolveas:theirs|'+path,'Use incoming · '+t.op.hash,'commit','theirs')}<pre class="pick">${esc(f.theirs.trim())}</pre></div>`);
 },
 resolveas:s=>{
  const [side,path]=s.split('|'),t=treeNow(),f=t.edits.find(x=>x.conflict&&x.path===path);
  if(!f)return dismiss();
  const result=f.resolved[side];
  t.edits=t.edits.filter(x=>x!==f);
  if(result)t.edits.unshift({...result,staged:true,part:0,fromOp:true});
  state.edit='';go('changes');notify(`${basename(f)} resolved · ${side==='ours'?'kept '+t.branch+' (no change left)':'used '+t.op.hash+' · staged'}`);
 },
 abortop:()=>{
  const t=treeNow(),k=t.op.kind,kept=t.edits.filter(f=>!f.fromOp);
  confirmAction(`Abort ${k}?`,`Drops the partial ${k} of ${t.op.hash}.${kept.length?` Your other changes stay: ${kept.map(f=>f.path).join(', ')}.`:''}`,'abortnow','Abort '+k,true);
 },
 abortnow:()=>{const t=treeNow(),k=t.op.kind;t.edits=t.edits.filter(f=>!f.fromOp);Object.assign(t,{op:null,draft:''});state.edit='';go('changes');notify(`${k[0].toUpperCase()+k.slice(1)} aborted · other changes kept`)},
 skipop:()=>{const t=treeNow(),{kind,hash}=t.op;Object.assign(t,{op:null,draft:''});render();notify(`Skipped ${hash} · ${kind} finished`)},
 commit:()=>pushCommit(),commitpush:()=>{dismiss();pushCommit(true)},
 commitoptions:(_,el)=>menu(el,choice('commit','Commit staged files','commit','⌘ ↵')+choice('commitpush','Commit and push','push')+choice('stash','Stash changes…','stash')),
 stash:stashPanel,
 applystash:i=>{
   const t=treeNow(),s=t.stashes[i];
   if(s.edits.some(f=>t.edits.some(item=>item.path===f.path)))return notify('Stash overlaps local changes. Commit or stash first.');
   t.edits.push(...s.edits);t.stashes.splice(+i,1);go('changes');notify('Stash restored');
 },
 inspectstash:i=>{const s=treeNow().stashes[i];dialog(s.message,s.edits.map(f=>`<div class="bar slim">${esc(f.path)}</div>${diffLines(f,{mode:'unified'})}`).join(''),'diff',true)},
 dropstash:i=>confirmAction('Delete stash?',treeNow().stashes[i].message,'dropnow:'+i,'Delete',true),
 dropnow:i=>{treeNow().stashes.splice(i,1);render();stashPanel()},
 worksearch:()=>{state.workSearch=!state.workSearch;render();if(state.workSearch)focusInput('smallWorkSearch')},
 filter:k=>{state.filter=k;render()},
 clearfilter:()=>{Object.assign(state,{filter:'All',group:'All projects',workQuery:''}); render()},
 tree:i=>useTree(+i),
 changesfor:i=>useTree(+i,'changes'),
 newtree:s=>{const [from,mode]=(s||'').split('|');newTree(from,mode)},
 treemenu:(i,el)=>{const t=trees[i];menu(el,choice('tree:'+i,'Focus worktree','worktrees')+choice('target:'+i,'Open in…','open')+choice('copy:~/code/'+t.folder,'Copy path','copy')+choice('comparewt:'+i,'Compare with main','compare')+(t.branch!=='main'?line+choice('remove:'+i,'Remove worktree…','bin','','red'):''))},
 comparewt:i=>{moveTo(+i);compare('main',treeNow().branch)},
 remove:i=>{const t=trees[i];
 if(t.op){
  const u=unmerged(t),status=`${t.folder}: ${opLabel(t)} (${t.op.msg})${u.length?' · unmerged '+u.map(f=>f.path).join(', '):''} · ${plural(t.edits.length,'changed file')}`;
  return dialog(`${opLabel(t)} in ${t.folder}`,blank('Finish or abort it first',`Removing ${t.folder} now would lose the ${t.op.kind} and ${plural(t.edits.length,'changed file')}.`,`<div class="row">${button('copy:'+status,'Copy status','btn outline')}${button('changesfor:'+i,'Open Changes','btn primary')}</div>`,'warn'));
 }
 if(t.edits.length)return dialog('Worktree has local changes',blank('Keep your work first','Commit or stash the files before removing '+t.folder+'.',button('changesfor:'+i,'Inspect changes','btn primary'),'warn'));
 if(!state.confirm)return commands.removenow(i);
 confirmAction('Remove '+t.folder+'?','The sample branch '+t.branch+' will remain available.','removenow:'+i,'Remove worktree',true)},
 removenow:i=>{const t=trees[i];t.removed=true;const main=trees.find(w=>w.p===t.p&&w.branch==='main');if(state.last[t.p]===+i)state.last[t.p]=main.id;if(state.t===+i)moveTo(main.id);go('worktrees');notify('Worktree removed')},
 syncfor:i=>{
  const t=trees[i],a=ahead(t),pr=activePR(t);
  if(tracked(t)&&!a)return notify(behind(t)?`Nothing to push · pull ${plural(behind(t),'commit')} from origin/${t.branch}`:'Branch is up to date');
  confirmAction(tracked(t)?`Push ${plural(a,'commit')} to origin/${t.branch}?`:`Publish ${t.branch}?`,(tracked(t)?'':`Creates origin/${t.branch} with ${plural(a,'commit')}. `)+(pr?`PR #${pr.num} will include them. `:'')+'Preview only.','syncnow:'+i,tracked(t)?'Push':'Publish');
 },
 syncnow:i=>{const t=trees[i],p=projects[t.p];p.refs['origin/'+t.branch]=p.refs[t.branch];dismiss();render();notify('Preview · Pushed '+t.branch)},
 pr:i=>{state.prFilter='All';state.pr=+i;state.checks=false;go('reviews',true)},
 selectpr:i=>{state.pr=+i;state.checks=false;state.narrowDetail=true;render()},
 prfilter:f=>{state.prFilter=f;state.narrowDetail=false;render()},
 newpr:requestPr,
 externalpr:()=>{const p=prs[state.pr];dialog('Pull request #'+p.num,`<div class="pad"><h2>${esc(p.title)}</h2><p class="meta">${esc(projects[p.p].name)} · ${prLabel(p)}</p><p class="saved">${esc(p.body||'This sample pull request stays local. The connected app would open it on GitHub.')}</p>${actions('comparepr','View changes')}</div>`)},
 checks:()=>{state.checks=!state.checks;render()},
 retrychecks:()=>{const p=prs[state.pr];p.status='pending';render();setTimeout(()=>{p.status='ready';render();notify('Checks passed in the preview')},1400)},
 since:i=>{
  const pr=prs[i];state.pr=+i;deepLink(pr);
  compare(pr.reviewed,prHead(pr),+i);
 },
 comparepr:()=>{const pr=prs[state.pr];deepLink(pr);compare(prBase(pr),prHead(pr))},
 reviewcommit:h=>{deepLink(prs[state.pr]);focusHash(h)},
 complete:i=>{if(prs[i])setCheckpoint('pr',i,tip(ctx().head))},
 prmark:s=>{const [i,h,force]=s.split('|');setCheckpoint('pr',i,h,force)},
 localmark:s=>{const [b,h,force]=s.split('|');setCheckpoint('local',b,h,force)},
 localsince:b=>compare(project().local[b],b),
 moveback:i=>{
  const pr=prs[i],p=projects[pr.p],start=tip(prBase(pr),p);
  const older=history(pr.reviewed,p).filter(c=>c.hash!==pr.reviewed&&prCommits(pr).includes(c));
  dialog(`Move PR #${pr.num} checkpoint back`,`<div class="choices"><p class="meta">Now at ${pr.reviewed}. Pick where review restarts; later published commits show as new again.</p>${older.map(c=>choice(`prmark:${i}|${c.hash}`,c.msg,'commit',c.hash)).join('')}${start!==pr.reviewed?choice(`prmark:${i}|${start}`,'Start of PR · origin/'+pr.base,'branch',start):''}</div>`);
 },
 theme:n=>{state.theme=n;render()},
 toggle:n=>{state[n]=!state[n];render();notify('Saved for this preview')},
 demoerror:()=>dialog('Fetch failed',blank('Remote unavailable','Last successful fetch was '+state.fetch+'.',button('fetch','Retry','btn outline'),'warn'))
};
function command(action,el){
 const idx=action.indexOf(':'), key=idx===-1?action:action.slice(0,idx),arg=idx===-1?'':action.slice(idx+1);
 const inDialog=layer.contains(el);
 if(inDialog&&(modal==='menu'||modal==='palette'))dismiss();
 commands[key]?.(arg,el);
}
win.addEventListener('click',e=>{
 if(e.target.closest('.wf-ui'))return;
 if(e.target.matches('.overlay'))return dismiss();
 const el=e.target.closest('button[data-do]');
 if(el)command(el.dataset.do,el);
});
win.addEventListener('contextmenu',e=>{
 const branch=e.target.closest('[data-branch]'),commitRow=e.target.closest('[data-hash]'), repo=e.target.closest('.repo');
 if(!branch&&!commitRow&&!repo)return;
 e.preventDefault();
 if(branch)branchMenu(branch,branch.dataset.branch);
 if(commitRow)showCommitMenu(commitRow.dataset.hash,commitRow);
 if(repo){const id=repo.dataset.do.split(':')[1];menu(repo,choice('target:'+state.last[id],'Open in…','terminal')+choice('railpin:'+id,state.pinned[id]?'Unpin project':'Pin project','pin'))}
});
win.addEventListener('scroll',e=>{if(e.target.matches?.('.graphscroll'))ctx().scroll=e.target.scrollTop},true);
win.addEventListener('input',e=>{
 const {id,value}=e.target;
 if(id==='query')showPalette(value);
 if(id==='summary'){
  treeNow().draft=value;$('#chars').textContent=value.length+'/72';
  const s=parts();$('#submitcommit').disabled=!value.trim()||!s.staged.length||s.conflicts.length>0;
 }
 if(id==='description')treeNow().desc=value;
 if(id==='historySearch'||id==='workSearch'||id==='smallWorkSearch'){
  const pos=e.target.selectionStart;
  if(id==='historySearch'){ctx().query=value;ctx().scroll=0}else state.workQuery=value;
  render();focusInput(id);$('#'+id).setSelectionRange(pos,pos);
 }
});
win.addEventListener('change',e=>{
 const {id,value}=e.target;
 if(id==='treeProject'){state.group=value;render()}
 if(id==='editor'){state.editor=value;render();notify('Default app updated')}
 if(id==='prhead')$('#prtitle').value=getCommit(value).msg;
 if(id==='prhead'||id==='prbase')refreshPrForm();
});
layer.addEventListener('submit',e=>{
 e.preventDefault();
 const kind=e.target.dataset.form, t=treeNow();
 const error=message=>{$('#formError').textContent=message;$('#formError').hidden=false};
 if(kind==='savestash'){
  if(t.op)return error(`Can’t stash during a ${t.op.kind}.`);
  t.stashes.unshift({message:$('#stashName').value,edits:t.edits});t.edits=[];go('changes');notify('Saved to stashes');return;
 }
 if(kind==='createpr'){
  const base=$('#prbase').value,head=$('#prhead').value,title=$('#prtitle').value.trim(),plan=prPlan(base,head),p=project();
  if(plan.error)return error(plan.error);
  if(!title)return error('Add a title.');
  if(prs.some(x=>x.p===t.p&&x.branch===head))return error(head+' already has a pull request.');
  p.refs['origin/'+head]=p.refs[head];
  pr(t.p,Math.max(...prs.map(x=>x.num))+1,title,head,0,tip('origin/'+base),'pending',base);
  prs.at(-1).body=$('#prbody').value;commands.pr(prs.length-1);
  notify(`PR #${prs.at(-1).num} created · ${base} ← ${head}${plan.label==='Create PR'?'':' · '+(plan.label.startsWith('Publish')?'published':'pushed')}`);return;
 }
 const mode=kind==='createtree'?$('#treeMode').value:'new', ref=kind==='createtree'?$('#treeRef').value:'';
 const n=mode==='new'?$('#branchName').value.trim():localName(ref), from=mode==='new'?$('#originRef').value:ref;
 if(mode==='new'){
  if(!/^[a-z0-9][a-z0-9._/-]*$/i.test(n)||n.includes('..')||n.endsWith('/')||n.startsWith('origin/'))return error('Choose a valid local branch name.');
  if(Object.hasOwn(project().refs,n))return error('A branch with that name already exists.');
 }else if(trees.some(w=>!w.removed&&w.p===t.p&&w.branch===n))return error(n+' is already open in another worktree.');
 if(kind==='createtree'){
  const folder=$('#treeFolder').value.trim();
  if(!/^[a-z0-9][a-z0-9_.-]*$/i.test(folder)||trees.some(w=>!w.removed&&w.folder===folder))return error('Choose a unique folder name without slashes.');
  if(mode!=='checkout')project().refs[n]=tip(from);
  const w=tree(t.p,n,folder,getCommit(n).time);useTree(w.id);
 }else{project().refs[n]=tip(from);commands.focus(n)}
 notify({checkout:'Checked out '+n,track:`Tracking ${from} as ${n}`,new:'Created '+n}[mode]+' in the preview');
});
document.addEventListener('keydown',e=>{
 if(e.target.closest?.('.wf-ui')||document.body.classList.contains('wf-commenting')||$('.wf-pop')||$('.wf-drawer:not([hidden])'))return;
 const cmd=e.metaKey||e.ctrlKey;
 if(cmd&&e.key.toLowerCase()==='k'){e.preventDefault();modal==='palette'?dismiss():openPalette();return}
 if(e.key==='Escape'){
  if(layer.firstChild)dismiss();
  else if(state.narrowDetail){state.narrowDetail=false;render()}
  else if(state.searchOpen)commands.clearsearch();
  else if(state.view==='settings')go(state.oldPath);
  return;
 }
 if(modal==='palette'&&['ArrowDown','ArrowUp','Enter'].includes(e.key)){
   e.preventDefault();const items=[...$('#results').querySelectorAll('button')];if(!items.length)return;
   if(e.key==='Enter')return items[state.palette].click();
   items[state.palette].classList.remove('on');state.palette=(state.palette+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;
   items[state.palette].classList.add('on');items[state.palette].scrollIntoView({block:'nearest'});return;
 }
 if(modal)return;
 if(cmd&&e.key==='Enter'&&state.view==='changes'){e.preventDefault();pushCommit();return}
 if(/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))return;
 if(e.key==='/'&&state.view==='history'){e.preventDefault();commands.search()}
 if(state.view==='compare'&&ctx().tab==='Files'&&compareData().fs.length){
  if(e.key==='j')commands.nextfile();
  if(e.key==='k')commands.prevfile();
 }
});
$('#sizes').addEventListener('click',e=>{const b=e.target.closest('button');if(b){dismiss();command(b.dataset.do,b)}});
function readRoute(){
 const key=location.hash.slice(2).split('/')[0];
 return Object.hasOwn(views,key)||key==='settings'||key==='empty'?key:'history';
}
if(!embed){
 window.addEventListener('hashchange',()=>{const key=readRoute();if(key!==state.view)go(key)});
 if(!location.hash)location.hash='/'+(document.body.dataset.start||'history');
 state.view=readRoute();
}
// PR #48: one published commit since review, two local commits not in the PR yet.
console.assert(unseen(prs[0]).length===1 && unpushed(prs[0]).length===2 && totals(first.edits)[0]===23,'Sample review and file counts');
console.assert(chunks(changedFiles([{files:[files[15]]},{files:[files[0]]}])[0]).length===4,'Compare keeps hunks from every commit touching a path');
render();

