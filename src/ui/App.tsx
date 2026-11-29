import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { initWebGPU, createLoop } from 'ygg-engine';
import { Visualizer, type Diagnostics } from '../visualizer.js';
import { Library, presetPath, libPath, safeName } from '../library.js';
import { parsePreset, serializePreset, BLANK_PRESET, SECTIONS, type Section, type Preset } from '../preset.js';
import { CodeEditor } from './CodeEditor.js';
import { REFERENCE } from './reference.js';

const DRAFTS_KEY = 'ygg-drop:drafts';
const PREFS_KEY = 'ygg-drop:prefs';

interface Prefs { pack: string; preset: string | null; split: number; editorOpen: boolean; duration: number; sidebar: boolean }
const DEFAULT_PREFS: Prefs = { pack: 'core', preset: null, split: 0.5, editorOpen: true, duration: 30, sidebar: true };

function loadJSON<T>(key: string, fallback: T): T {
  try { return { ...fallback, ...JSON.parse(localStorage.getItem(key) ?? '{}') }; } catch { return fallback; }
}
function saveJSON(key: string, v: unknown) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* ignore */ }
}

type Tab = Section | `lib:${string}` | 'ref';
type Pending =
  | { kind: 'new-preset' } | { kind: 'duplicate' } | { kind: 'rename' } | { kind: 'new-pack' } | { kind: 'new-lib' }
  | null;

function debounce<A extends unknown[]>(ms: number, fn: (...a: A) => void) {
  let t = 0;
  return (...a: A) => { clearTimeout(t); t = window.setTimeout(() => fn(...a), ms); };
}

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const meterRefs = useRef<(HTMLDivElement | null)[]>([]);
  const fpsRef = useRef<HTMLSpanElement>(null);
  const seekRef = useRef<HTMLDivElement>(null);
  const viz = useRef<Visualizer | null>(null);
  const library = useRef(new Library()).current;

  const [status, setStatus] = useState<'loading' | 'ready' | string>('loading');
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const [prefs, setPrefs] = useState<Prefs>(() => loadJSON(PREFS_KEY, DEFAULT_PREFS));
  const [drafts, setDrafts] = useState<Record<string, string>>(() => loadJSON(DRAFTS_KEY, {}));
  const [current, setCurrent] = useState<{ pack: string; name: string } | null>(null);
  const [tab, setTab] = useState<Tab>('frame');
  const [diags, setDiags] = useState<Diagnostics>({});
  const [autoCycle, setAutoCycle] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [audioLabel, setAudioLabel] = useState('');
  const [playing, setPlaying] = useState(false);
  const [overlay, setOverlay] = useState(true);
  const [pending, setPending] = useState<Pending>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [toast, setToast] = useState('');

  const say = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast(t => (t === m ? '' : t)), 3500); }, []);
  const updatePrefs = (p: Partial<Prefs>) => setPrefs(prev => ({ ...prev, ...p }));
  useEffect(() => saveJSON(PREFS_KEY, prefs), [prefs]);
  useEffect(() => saveJSON(DRAFTS_KEY, drafts), [drafts]);

  const textOf = useCallback((path: string) => drafts[path] ?? library.files[path] ?? '', [drafts, library]);
  const effectiveLib = useCallback((d: Record<string, string>) => {
    const lib = library.lib();
    for (const [k, v] of Object.entries(d)) if (k.startsWith('lib/')) lib[k.slice(4, -5)] = v;
    return lib;
  }, [library]);

  const curPath = current ? presetPath(current.pack, current.name) : null;
  const preset: Preset | null = useMemo(() => (curPath ? parsePreset(textOf(curPath)) : null), [curPath, textOf]);

  // ── boot ──────────────────────────────────────────────────────────────
  useEffect(() => {
    let stopLoop = () => {};
    (async () => {
      try {
        const gpu = await initWebGPU(canvasRef.current!);
        await library.load();
        const v = new Visualizer(gpu);
        viz.current = v;
        v.onDiagnostics = setDiags;
        v.audio.element.addEventListener('play', () => setPlaying(true));
        v.audio.element.addEventListener('pause', () => setPlaying(false));
        const r = paneRef.current!.getBoundingClientRect();
        v.resize(r.width, r.height);

        const loop = createLoop();
        loop.tick.add(dt => {
          v.tick(dt);
          // per-frame values go straight to the DOM, never through React state
          const L = v.audio.levels;
          [L.bass, L.mid, L.treb].forEach((x, i) => {
            const el = meterRefs.current[i];
            if (el) el.style.transform = `scaleY(${Math.min(1, x / 3)})`;
          });
          if (fpsRef.current && v.frame % 15 === 0) fpsRef.current.textContent = `${v.fps.toFixed(0)} fps`;
          const el = v.audio.element;
          if (seekRef.current && el.duration) seekRef.current.style.transform = `scaleX(${el.currentTime / el.duration})`;
        });
        loop.start();
        stopLoop = () => loop.stop();
        setStatus('ready');
      } catch (e) {
        setStatus(String((e as Error).message ?? e));
      }
    })();
    return () => stopLoop();
  }, [library]);

  // pick the initial preset once the library is loaded
  useEffect(() => {
    if (status !== 'ready' || current) return;
    const packs = library.packs();
    const pack = packs.includes(prefs.pack) ? prefs.pack : packs[0];
    if (!pack) return;
    const list = library.presets(pack);
    const name = prefs.preset && list.includes(prefs.preset) ? prefs.preset : list[0];
    if (name) select(pack, name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  // keep the GPU canvas matched to its pane
  useEffect(() => {
    const pane = paneRef.current!;
    const ro = new ResizeObserver(([e]) => viz.current?.resize(e.contentRect.width, e.contentRect.height));
    ro.observe(pane);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const v = viz.current;
    if (!v) return;
    v.autoCycle = autoCycle;
    v.duration = prefs.duration;
  }, [autoCycle, prefs.duration, status]);

  // ── presets ───────────────────────────────────────────────────────────
  const select = useCallback((pack: string, name: string, d = drafts) => {
    const path = presetPath(pack, name);
    setCurrent({ pack, name });
    updatePrefs({ pack, preset: name });
    const v = viz.current;
    if (!v) return;
    v.setLib(effectiveLib(d));
    void v.load(parsePreset(d[path] ?? library.files[path] ?? ''));
  }, [drafts, effectiveLib, library]);

  const step = useCallback((dir: 1 | -1) => {
    if (!current) return;
    const list = library.presets(current.pack);
    if (!list.length) return;
    let i = list.indexOf(current.name);
    if (shuffle && list.length > 1) {
      let j = i;
      while (j === i) j = Math.floor(Math.random() * list.length);
      i = j;
    } else i = (i + dir + list.length) % list.length;
    select(current.pack, list[i]);
  }, [current, library, select, shuffle]);

  useEffect(() => { if (viz.current) viz.current.onCycle = () => step(1); }, [step, status]);

  // ── editing ───────────────────────────────────────────────────────────
  const compileSection = useMemo(() => {
    const per = new Map<Section, (p: Preset) => void>();
    return (s: Section, p: Preset) => {
      if (!per.has(s)) per.set(s, debounce(200, (q: Preset) => { void viz.current?.update(s, q); }));
      per.get(s)!(p);
    };
  }, []);
  const relink = useMemo(() => debounce(250, (lib: Record<string, string>) => {
    viz.current?.setLib(lib);
    void viz.current?.relink();
  }), []);

  const setDraft = (path: string, text: string, saved: string | undefined) => {
    setDrafts(d => {
      const n = { ...d };
      if (saved !== undefined && text === saved) delete n[path]; else n[path] = text;
      if (path.startsWith('lib/')) relink(effectiveLib(n));
      return n;
    });
  };

  const onEdit = (text: string) => {
    if (tab === 'ref') return;
    if (tab.startsWith('lib:')) {
      const p = libPath(tab.slice(4));
      setDraft(p, text, library.files[p]);
      return;
    }
    if (!preset || !curPath) return;
    const s = tab as Section;
    if (preset[s] === text) return;
    const next = { ...preset, [s]: text };
    const saved = library.files[curPath];
    setDraft(curPath, serializePreset(next), saved !== undefined ? serializePreset(parsePreset(saved)) : undefined);
    compileSection(s, next);
  };

  const save = async () => {
    const path = tab.startsWith('lib:') ? libPath(tab.slice(4)) : curPath;
    if (!path || drafts[path] === undefined) return;
    try {
      await library.write(path, drafts[path]);
      setDrafts(d => { const n = { ...d }; delete n[path]; return n; });
      say(`saved ${path}${library.persistsToDisk ? '' : ' (browser storage)'}`);
      bump();
    } catch (e) { say(`save failed: ${(e as Error).message}`); }
  };

  const revert = () => {
    const path = tab.startsWith('lib:') ? libPath(tab.slice(4)) : curPath;
    if (!path || drafts[path] === undefined) return;
    const n = { ...drafts };
    delete n[path];
    setDrafts(n);
    if (path.startsWith('lib/')) relink(effectiveLib(n));
    else if (current) select(current.pack, current.name, n);
  };

  // ── pack / preset / lib management ───────────────────────────────────
  const browsePack = prefs.pack;
  const submitName = async (raw: string) => {
    const name = safeName(raw);
    const p = pending;
    setPending(null);
    try {
      if (p?.kind === 'new-pack') {
        await library.write(presetPath(name, 'untitled'), serializePreset(BLANK_PRESET));
        updatePrefs({ pack: name });
        bump();
        select(name, 'untitled');
      } else if (p?.kind === 'new-preset' || p?.kind === 'duplicate') {
        const path = presetPath(browsePack, name);
        if (path in library.files) throw new Error(`${name} already exists in ${browsePack}`);
        const text = p.kind === 'duplicate' && curPath ? textOf(curPath) : serializePreset(BLANK_PRESET);
        await library.write(path, text);
        bump();
        select(browsePack, name);
      } else if (p?.kind === 'rename' && current) {
        const to = presetPath(current.pack, name);
        await library.rename(presetPath(current.pack, current.name), to);
        if (curPath && drafts[curPath] !== undefined) {
          setDrafts(d => { const n = { ...d, [to]: d[curPath] }; delete n[curPath]; return n; });
        }
        setCurrent({ pack: current.pack, name });
        updatePrefs({ preset: name });
        bump();
      } else if (p?.kind === 'new-lib') {
        const path = libPath(name);
        if (path in library.files) throw new Error(`lib/${name} already exists`);
        await library.write(path, `// lib/${name}.wgsl — use with #include "${name}"\n\n`);
        bump();
        setTab(`lib:${name}`);
      }
    } catch (e) { say((e as Error).message); }
  };

  const deletePath = async (path: string) => {
    if (confirmDelete !== path) { setConfirmDelete(path); window.setTimeout(() => setConfirmDelete(c => (c === path ? null : c)), 3000); return; }
    setConfirmDelete(null);
    await library.remove(path);
    setDrafts(d => { const n = { ...d }; delete n[path]; return n; });
    bump();
    if (path === curPath && current) {
      const list = library.presets(current.pack);
      if (list.length) select(current.pack, list[0]);
      else setCurrent(null);
    }
    if (path.startsWith('lib/')) { setTab('frame'); relink(effectiveLib(drafts)); }
  };

  const exportPack = () => {
    const blob = new Blob([library.exportPack(browsePack)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${browsePack}.dropack.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const importFile = async (file: File) => {
    try {
      if (file.name.endsWith('.json')) {
        const name = await library.importPack(await file.text());
        updatePrefs({ pack: name });
        bump();
        say(`imported pack ${name}`);
      } else if (file.name.endsWith('.drop')) {
        const name = safeName(file.name.replace(/\.drop$/, ''));
        await library.write(presetPath(browsePack, name), await file.text());
        bump();
        select(browsePack, name);
      } else if (file.type.startsWith('audio/') || file.type.startsWith('video/') || /\.(mp3|flac|wav|ogg|m4a|aac|opus|webm)$/i.test(file.name)) {
        await viz.current?.audio.playFile(file);
        setAudioLabel(file.name);
      } else say(`don't know what to do with ${file.name}`);
    } catch (e) { say((e as Error).message); }
  };

  // ── audio ─────────────────────────────────────────────────────────────
  const fileInput = useRef<HTMLInputElement>(null);
  const packInput = useRef<HTMLInputElement>(null);
  const useMic = async () => {
    try { await viz.current?.audio.useMic(); setAudioLabel('Microphone'); } catch (e) { say((e as Error).message); }
  };
  const useTab = async () => {
    try { await viz.current?.audio.useTab(); setAudioLabel('Tab audio'); } catch (e) { say((e as Error).message); }
  };
  const togglePlay = () => {
    const el = viz.current?.audio.element;
    if (!el?.src) return;
    if (el.paused) void el.play(); else el.pause();
  };
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = viz.current?.audio.element;
    if (!el?.duration) return;
    const r = e.currentTarget.getBoundingClientRect();
    el.currentTime = ((e.clientX - r.left) / r.width) * el.duration;
  };

  // ── keys ──────────────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('.cm-editor') || t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      switch (e.key) {
        case 'e': case 'E': updatePrefs({ editorOpen: !prefs.editorOpen }); break;
        case 'ArrowRight': case 'n': step(1); break;
        case 'ArrowLeft': case 'p': step(-1); break;
        case 'f': case 'F':
          if (document.fullscreenElement) void document.exitFullscreen();
          else void paneRef.current?.requestFullscreen();
          break;
        case 'c': case 'C': viz.current?.renderer.clear(); break;
        case 'h': case 'H': setOverlay(o => !o); break;
        case ' ': e.preventDefault(); togglePlay(); break;
        default: return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ── split drag ────────────────────────────────────────────────────────
  const dragSplit = (e: React.PointerEvent) => {
    e.preventDefault();
    const move = (ev: PointerEvent) => updatePrefs({ split: Math.min(0.85, Math.max(0.15, ev.clientX / window.innerWidth)) });
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // ── render ────────────────────────────────────────────────────────────
  const packs = status === 'ready' ? library.packs() : [];
  const presetList = status === 'ready' ? library.presets(browsePack) : [];
  const libNames = status === 'ready' ? library.libNames() : [];
  const allDiags = Object.values(diags).flat();
  const tabFile = tab === 'ref' ? 'ref' : tab.startsWith('lib:') ? `lib/${tab.slice(4)}` : tab;
  const editorText = tab === 'ref' ? REFERENCE
    : tab.startsWith('lib:') ? textOf(libPath(tab.slice(4)))
    : preset?.[tab as Section] ?? '';
  const curDirty = tab.startsWith('lib:') ? drafts[libPath(tab.slice(4))] !== undefined : !!curPath && drafts[curPath] !== undefined;

  return (
    <div className="app" onDragOver={e => e.preventDefault()} onDrop={e => {
      e.preventDefault();
      for (const f of Array.from(e.dataTransfer.files)) void importFile(f);
    }}>
      <div className="viz-pane" ref={paneRef} style={{ width: prefs.editorOpen ? `${prefs.split * 100}%` : '100%' }}>
        <canvas ref={canvasRef} />
        {status !== 'ready' && <div className="status">{status === 'loading' ? 'starting WebGPU…' : `Error: ${status}`}</div>}
        {overlay && (
          <div className="overlay">
            <div className="bar">
              <button onClick={() => step(-1)} title="Previous (←)">◀</button>
              <span className="preset-name">{current ? `${current.pack} / ${current.name}` : '—'}</span>
              <button onClick={() => step(1)} title="Next (→)">▶</button>
              <label className="chk" title="Advance automatically"><input type="checkbox" checked={autoCycle} onChange={e => setAutoCycle(e.target.checked)} />cycle</label>
              <input className="num" type="number" min={3} value={prefs.duration} onChange={e => updatePrefs({ duration: Math.max(3, Number(e.target.value) || 30) })} title="Seconds per preset" />s
              <label className="chk"><input type="checkbox" checked={shuffle} onChange={e => setShuffle(e.target.checked)} />shuffle</label>
              <span className="spacer" />
              <span className="fps" ref={fpsRef} />
              <button onClick={() => updatePrefs({ editorOpen: !prefs.editorOpen })} title="Toggle editor (E)">{prefs.editorOpen ? 'hide editor' : 'editor'}</button>
            </div>
            <div className="bar audio">
              <button onClick={() => fileInput.current?.click()}>file</button>
              <button onClick={useMic}>mic</button>
              <button onClick={useTab} title="Share a tab with 'Share tab audio' ticked">tab</button>
              {viz.current?.audio.kind === 'file' && <button onClick={togglePlay}>{playing ? '❚❚' : '▶'}</button>}
              <span className="audio-label">{audioLabel || 'no audio — drop a file, or use mic / tab'}</span>
              <div className="meters">
                {['bass', 'mid', 'treb'].map((n, i) => (
                  <div key={n} className="meter" title={n}><div ref={el => { meterRefs.current[i] = el; }} /></div>
                ))}
              </div>
            </div>
            {viz.current?.audio.kind === 'file' && <div className="seek" onClick={seek}><div ref={seekRef} /></div>}
          </div>
        )}
        <input ref={fileInput} type="file" accept="audio/*,video/*" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
      </div>

      {prefs.editorOpen && <div className="divider" onPointerDown={dragSplit} />}

      {prefs.editorOpen && (
        <div className="editor-pane">
          {prefs.sidebar && (
            <aside className="sidebar">
              <div className="side-head">
                <select value={browsePack} onChange={e => updatePrefs({ pack: e.target.value })}>
                  {packs.map(p => <option key={p}>{p}</option>)}
                </select>
                <button title="New pack" onClick={() => setPending({ kind: 'new-pack' })}>+</button>
              </div>
              <div className="side-actions">
                <button onClick={() => setPending({ kind: 'new-preset' })}>new</button>
                <button onClick={() => setPending({ kind: 'duplicate' })} disabled={!current}>dup</button>
                <button onClick={() => setPending({ kind: 'rename' })} disabled={!current}>rename</button>
                <button onClick={exportPack} title="Download this pack (with its lib includes) as JSON">export</button>
                <button onClick={() => packInput.current?.click()} title="Import a pack .json or a .drop preset">import</button>
              </div>
              {pending && pending.kind !== 'new-lib' && (
                <NameInput
                  placeholder={pending.kind === 'new-pack' ? 'pack name' : pending.kind === 'rename' ? current?.name ?? '' : 'preset name'}
                  initial={pending.kind === 'rename' ? current?.name : pending.kind === 'duplicate' ? `${current?.name}-copy` : ''}
                  onSubmit={submitName} onCancel={() => setPending(null)}
                />
              )}
              <ul className="list">
                {presetList.map(name => {
                  const path = presetPath(browsePack, name);
                  const active = current?.pack === browsePack && current.name === name;
                  return (
                    <li key={name} className={active ? 'active' : ''} onClick={() => select(browsePack, name)}>
                      <span>{name}{drafts[path] !== undefined && <i className="dot" title="unsaved">●</i>}</span>
                      <button className={`del ${confirmDelete === path ? 'armed' : ''}`} onClick={e => { e.stopPropagation(); void deletePath(path); }}
                        title="Delete (click twice)">{confirmDelete === path ? 'sure?' : '×'}</button>
                    </li>
                  );
                })}
              </ul>
              <div className="side-head lib-head">
                <span>shader lib</span>
                <button title="New lib file" onClick={() => setPending({ kind: 'new-lib' })}>+</button>
              </div>
              {pending?.kind === 'new-lib' && <NameInput placeholder="lib name" initial="" onSubmit={submitName} onCancel={() => setPending(null)} />}
              <ul className="list">
                {libNames.map(n => {
                  const path = libPath(n);
                  return (
                    <li key={n} className={tab === `lib:${n}` ? 'active' : ''} onClick={() => setTab(`lib:${n}`)}>
                      <span>{n}{drafts[path] !== undefined && <i className="dot">●</i>}</span>
                      <button className={`del ${confirmDelete === path ? 'armed' : ''}`} onClick={e => { e.stopPropagation(); void deletePath(path); }}>
                        {confirmDelete === path ? 'sure?' : '×'}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="side-foot">{library.persistsToDisk ? 'saving to disk (dev)' : 'saving to browser storage'}</div>
              <input ref={packInput} type="file" accept=".json,.drop" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
            </aside>
          )}

          <div className="editor-main">
            <div className="tabs">
              <button className="side-toggle" onClick={() => updatePrefs({ sidebar: !prefs.sidebar })} title="Toggle browser">☰</button>
              {SECTIONS.map(s => (
                <button key={s} className={tab === s ? 'active' : ''} onClick={() => setTab(s)}>
                  {s}{diags[s]?.some(d => d.severity === 'error') && <i className="err">!</i>}
                </button>
              ))}
              {tab.startsWith('lib:') && <button className="active">lib/{tab.slice(4)}</button>}
              <span className="spacer" />
              <button className={tab === 'ref' ? 'active' : ''} onClick={() => setTab('ref')}>ref</button>
              <button onClick={revert} disabled={!curDirty} title="Discard unsaved changes">revert</button>
              <button onClick={() => void save()} disabled={!curDirty} className={curDirty ? 'primary' : ''} title="Ctrl+S">save</button>
            </div>
            {tab === 'ref'
              ? <pre className="reference">{REFERENCE}</pre>
              : (
                <CodeEditor
                  docKey={`${curPath}:${tab}`}
                  value={editorText}
                  language={tab === 'init' || tab === 'frame' ? 'js' : 'wgsl'}
                  diagnostics={diags[tabFile] ?? []}
                  libNames={() => library.libNames()}
                  onChange={onEdit}
                  onSave={() => void save()}
                />
              )}
            <div className={`problems ${allDiags.length ? 'has' : ''}`}>
              {allDiags.length === 0
                ? <span className="ok">✓ compiled</span>
                : allDiags.map((d, i) => (
                  <div key={i} className={d.severity} onClick={() => {
                    if ((SECTIONS as readonly string[]).includes(d.file)) setTab(d.file as Section);
                    else if (d.file.startsWith('lib/')) setTab(`lib:${d.file.slice(4)}`);
                  }}>
                    <b>{d.file}:{d.line}</b> {d.message}
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function NameInput({ placeholder, initial, onSubmit, onCancel }: {
  placeholder: string; initial?: string; onSubmit: (v: string) => void; onCancel: () => void;
}) {
  const [v, setV] = useState(initial ?? '');
  return (
    <form className="name-input" onSubmit={e => { e.preventDefault(); if (v.trim()) onSubmit(v); }}>
      <input autoFocus value={v} placeholder={placeholder} onChange={e => setV(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') onCancel(); }} onBlur={onCancel} />
    </form>
  );
}
