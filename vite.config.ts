import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

// Content that the in-app editor reads and writes. Preset packs are folders of
// `.drop` files; the shader library is a folder of `.wgsl` snippets.
const ROOT = __dirname;
const CONTENT_DIRS = ['packs', 'lib'];
const VALID_PATH = /^(packs\/[\w-]+\/[\w .-]+\.drop|lib\/[\w-]+\.wgsl)$/;

function walk(dir: string, out: Record<string, string>) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out[path.relative(ROOT, full).split(path.sep).join('/')] = fs.readFileSync(full, 'utf8');
  }
}

/**
 * Dev-only file API so edits made in the browser land on disk (and in git).
 * Loopback only, like every other dev server here. The production build has
 * no server, so the app falls back to localStorage there.
 */
function contentApi(): Plugin {
  return {
    name: 'ygg-drop-content-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/fs', (req, res) => {
        const url = new URL(req.url ?? '/', 'http://local');
        const send = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(body));
        };

        if (req.method === 'GET') {
          const files: Record<string, string> = {};
          for (const d of CONTENT_DIRS) walk(path.join(ROOT, d), files);
          return send(200, { files });
        }

        const rel = url.searchParams.get('path') ?? '';
        if (!VALID_PATH.test(rel)) return send(400, { error: `invalid path: ${rel}` });
        const abs = path.join(ROOT, rel);

        if (req.method === 'DELETE') {
          if (fs.existsSync(abs)) fs.unlinkSync(abs);
          const dir = path.dirname(abs);
          if (rel.startsWith('packs/') && fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
          return send(200, { ok: true });
        }

        if (req.method === 'PUT') {
          let body = '';
          req.setEncoding('utf8');
          req.on('data', chunk => { body += chunk; });
          req.on('end', () => {
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            fs.writeFileSync(abs, body);
            send(200, { ok: true });
          });
          return;
        }

        send(405, { error: 'method not allowed' });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), contentApi()],
  server: {
    port: 5185,
    // Saving from the editor writes these; don't let that trigger a page reload.
    watch: { ignored: ['**/packs/**', '**/lib/**'] },
  },
  // ygg-ui is linked from ../ygg-ui, which has its own React for Storybook; force one copy.
  resolve: { dedupe: ['react', 'react-dom'] },
  build: {
    target: 'es2022',
    // The landing page and docs at /, the player at /player/, and a redirect from the old /docs/.
    rollupOptions: { input: { main: path.join(ROOT, 'index.html'), player: path.join(ROOT, 'player/index.html'), docs: path.join(ROOT, 'docs/index.html') } },
  },
});
