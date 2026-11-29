// The content store: preset packs (`packs/<pack>/<name>.drop`) and the shader
// library (`lib/<name>.wgsl`).
//
// Dev:  read from and written to disk through the Vite middleware, so your
//       edits are real files you can commit.
// Prod: the files bundled at build time, plus a localStorage overlay holding
//       anything edited or added in the browser. Export/import moves packs
//       between the two.

const bundled = import.meta.glob(['/packs/**/*.drop', '/lib/*.wgsl'], {
  eager: true, query: '?raw', import: 'default',
}) as Record<string, string>;

const OVERLAY_KEY = 'ygg-drop:overlay';
const DELETED = '\u0000deleted';
const HAS_DISK = import.meta.env.DEV;

export type Files = Record<string, string>;

function readOverlay(): Files {
  try { return JSON.parse(localStorage.getItem(OVERLAY_KEY) ?? '{}'); } catch { return {}; }
}
function writeOverlay(o: Files) {
  try { localStorage.setItem(OVERLAY_KEY, JSON.stringify(o)); } catch { /* storage full or blocked */ }
}

export class Library {
  files: Files = {};
  readonly persistsToDisk = HAS_DISK;

  async load() {
    let base: Files;
    if (HAS_DISK) {
      base = (await (await fetch('/api/fs')).json()).files;
    } else {
      base = Object.fromEntries(Object.entries(bundled).map(([k, v]) => [k.replace(/^\//, ''), v]));
      for (const [k, v] of Object.entries(readOverlay())) {
        if (v === DELETED) delete base[k]; else base[k] = v;
      }
    }
    this.files = base;
  }

  // ── queries ──
  packs(): string[] {
    const s = new Set<string>();
    for (const k of Object.keys(this.files)) {
      const m = /^packs\/([^/]+)\//.exec(k);
      if (m) s.add(m[1]);
    }
    return [...s].sort();
  }

  presets(pack: string): string[] {
    const pre = `packs/${pack}/`;
    return Object.keys(this.files)
      .filter(k => k.startsWith(pre) && k.endsWith('.drop'))
      .map(k => k.slice(pre.length, -5))
      .sort((a, b) => a.localeCompare(b));
  }

  libNames(): string[] {
    return Object.keys(this.files).filter(k => k.startsWith('lib/')).map(k => k.slice(4, -5)).sort();
  }

  /** name -> source, for `#include "name"` */
  lib(): Record<string, string> {
    return Object.fromEntries(this.libNames().map(n => [n, this.files[`lib/${n}.wgsl`]]));
  }

  // ── writes ──
  async write(path: string, text: string) {
    this.files[path] = text;
    if (HAS_DISK) {
      const r = await fetch(`/api/fs?path=${encodeURIComponent(path)}`, { method: 'PUT', body: text });
      if (!r.ok) throw new Error((await r.json()).error ?? `save failed (${r.status})`);
    } else {
      const o = readOverlay(); o[path] = text; writeOverlay(o);
    }
  }

  async remove(path: string) {
    delete this.files[path];
    if (HAS_DISK) {
      await fetch(`/api/fs?path=${encodeURIComponent(path)}`, { method: 'DELETE' });
    } else {
      const o = readOverlay(); o[path] = DELETED; writeOverlay(o);
    }
  }

  async rename(from: string, to: string) {
    if (from === to) return;
    if (to in this.files) throw new Error(`${to} already exists`);
    const text = this.files[from];
    await this.write(to, text);
    await this.remove(from);
  }

  // ── packs as single JSON files ──
  exportPack(pack: string): string {
    const pre = `packs/${pack}/`;
    const presets = Object.fromEntries(
      Object.entries(this.files).filter(([k]) => k.startsWith(pre)).map(([k, v]) => [k.slice(pre.length, -5), v]),
    );
    // carry every lib file the pack includes, so it works elsewhere
    const used = new Set<string>();
    const scan = (src: string) => {
      for (const m of src.matchAll(/#include\s+"([\w-]+)"/g)) {
        if (!used.has(m[1]) && this.files[`lib/${m[1]}.wgsl`] !== undefined) {
          used.add(m[1]);
          scan(this.files[`lib/${m[1]}.wgsl`]);
        }
      }
    };
    Object.values(presets).forEach(scan);
    const lib = Object.fromEntries([...used].map(n => [n, this.files[`lib/${n}.wgsl`]]));
    return JSON.stringify({ format: 'ygg-drop-pack', version: 1, pack, presets, lib }, null, 2);
  }

  /** Returns the pack name it was imported as. Lib files only fill gaps; existing ones win. */
  async importPack(json: string): Promise<string> {
    const data = JSON.parse(json);
    if (data?.format !== 'ygg-drop-pack') throw new Error('not a ygg-drop pack file');
    let name = safeName(String(data.pack ?? 'imported'));
    while (this.packs().includes(name)) name = `${name}-2`;
    for (const [preset, text] of Object.entries(data.presets ?? {})) {
      await this.write(`packs/${name}/${safeName(preset)}.drop`, String(text));
    }
    for (const [lib, text] of Object.entries(data.lib ?? {})) {
      const p = `lib/${safeName(lib)}.wgsl`;
      if (!(p in this.files)) await this.write(p, String(text));
    }
    return name;
  }
}

export function safeName(s: string): string {
  return s.trim().replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'untitled';
}

export function presetPath(pack: string, name: string) { return `packs/${pack}/${name}.drop`; }
export function libPath(name: string) { return `lib/${name}.wgsl`; }
