// Serves the wireframe and keeps its comments in comments.json beside it.
// Run once with node server.mjs. One loopback listener per opening view.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('.', import.meta.url));
const store = join(dir, 'comments.json');
const firstPort = Number(process.env.PORT ?? 4410);
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

const views = ['history', 'compare', 'changes', 'worktrees', 'reviews'];
for (const [index, view] of views.entries()) {
  const port = firstPort + index;
  const hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
  createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  // Blocks DNS rebinding (foreign Host) and cross-site writes (foreign Origin).
  if (!hosts.includes(req.headers.host)) return res.writeHead(403).end();
  const origin = req.headers.origin;
  if (req.method !== 'GET' && origin && !hosts.some((h) => origin === `http://${h}`)) return res.writeHead(403).end();
  try {
    if (url.pathname === '/api/comments') {
      if (req.method === 'GET') {
        const body = await readFile(store, 'utf8').catch(() => '[]');
        return res.writeHead(200, { 'content-type': 'application/json' }).end(body);
      }
      if (req.method === 'PUT') {
        let body = '';
        for await (const chunk of req) { body += chunk; if (body.length > 1_000_000) return res.writeHead(413).end(); }
        const incoming = JSON.parse(body);
        if (!Array.isArray(incoming)) return res.writeHead(400).end();
        // Merge by id, newest edit wins, so a stale tab can't undo someone else's change.
        // ponytail: last-write-wins per comment; fine for a few people on one wireframe.
        const stamp = (c) => c.updatedAt ?? c.createdAt ?? '';
        const merged = new Map(JSON.parse(await readFile(store, 'utf8').catch(() => '[]')).map((c) => [c.id, c]));
        for (const c of incoming) if (c?.id && (!merged.has(c.id) || stamp(c) >= stamp(merged.get(c.id)))) merged.set(c.id, c);
        const out = JSON.stringify([...merged.values()], null, 2);
        await writeFile(store, out + '\n');
        return res.writeHead(200, { 'content-type': 'application/json' }).end(out);
      }
      return res.writeHead(405).end();
    }
    if (url.pathname === '/api/upload' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) { body += chunk; if (body.length > 15_000_000) return res.writeHead(413).end(); }
      const m = /^data:image\/(png|jpeg|webp|gif);base64,(.+)$/.exec(JSON.parse(body).data ?? '');
      if (!m) return res.writeHead(400).end();
      const name = `refs/${Date.now()}-${randomUUID().slice(0, 8)}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
      await mkdir(join(dir, 'refs'), { recursive: true });
      await writeFile(join(dir, name), Buffer.from(m[2], 'base64'));
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ path: name }));
    }
    const file = normalize(join(dir, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!file.startsWith(dir) || file.endsWith('.mjs')) return res.writeHead(404).end();
    const data = file === join(dir,'index.html')
      ? (await readFile(file, 'utf8')).replace('<body>', `<body data-start="${view}">`)
      : await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(data);
  } catch {
    res.writeHead(404).end();
  }
  }).listen(port, '127.0.0.1', () => console.log(`${view} · http://localhost:${port}`));
}
