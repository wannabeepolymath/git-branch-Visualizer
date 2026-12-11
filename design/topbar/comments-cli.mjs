// Read and answer wireframe comments from the terminal. Talks to server.mjs.
//   node comments-cli.mjs list [port]                    open comments (not resolved, not deleted)
//   node comments-cli.mjs reply <id-prefix> "text" [port] reply and mark "Fixed — please verify"
// It never resolves a comment: the person who wrote it checks the fix and resolves it.
const [cmd, a, b, c] = process.argv.slice(2);
const port = (cmd === 'list' ? a : c) ?? process.env.PORT ?? 4400;
const base = `http://localhost:${port}/api/comments`;
const all = await (await fetch(base)).json();
const live = all.filter((x) => !x.deleted);

if (cmd === 'list') {
  const open = live.filter((x) => !x.resolved);
  console.log(`${open.length} open (${open.filter((x) => x.fixed).length} fixed, waiting for the author to verify)`);
  for (const x of open) {
    console.log(`\n${x.id.slice(0, 8)}  ${x.route}  ${x.fixed ? '[fixed — verify]' : '[NEW]'}`);
    console.log(`  on:   ${x.on}`);
    console.log(`  text: ${x.text}`);
    if (x.images?.length) console.log(`  images: ${x.images.join(', ')}  (files sit next to the page)`);
    if (x.reply) console.log(`  your last reply: ${x.reply}`);
  }
} else if (cmd === 'reply' && a && b) {
  const hits = live.filter((x) => x.id.startsWith(a));
  if (hits.length !== 1) { console.error(`${hits.length} comments match "${a}" — use a longer id prefix`); process.exit(1); }
  Object.assign(hits[0], { reply: b, fixed: true, resolved: false, updatedAt: new Date().toISOString() });
  await fetch(base, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(all) });
  console.log(`replied to ${hits[0].id.slice(0, 8)}; it now shows "Fixed — please verify"`);
} else {
  console.error('usage: node comments-cli.mjs list [port] | reply <id-prefix> "text" [port]');
  process.exit(1);
}
