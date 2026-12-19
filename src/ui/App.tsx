import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type FormEvent } from 'react';
import { initWebGPU, createLoop } from 'ygg-engine';
import {
  AlertDialog, Button, Checkbox, ChevronLeftIcon, ChevronRightIcon, Code, Dialog, Dropdown, FileButton, Input, Menu,
  MenuDivider, MenuIcon, MenuItem, NumberInput, PauseIcon, PlayIcon, Range, Row, RowList, Splitter, Tabs, Text, Toolbar, ToolbarSeparator, ToastProvider, TreeView,
  useHotkeys, useToast, type TreeNode,
} from '@mozabes/ygg-ui';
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
type NameAction = 'new-preset' | 'duplicate' | 'rename' | 'new-pack' | 'new-lib';
const NAME_TITLES: Record<NameAction, string> = {
  'new-preset': 'New preset', duplicate: 'Duplicate preset', rename: 'Rename preset', 'new-pack': 'New pack', 'new-lib': 'New lib file',
};

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function debounce<A extends unknown[]>(ms: number, fn: (...a: A) => void) {
  let t = 0;
  return (...a: A) => { clearTimeout(t); t = window.setTimeout(() => fn(...a), ms); };
}

export function App() {
  return (
    <ToastProvider position="bottom">
      <DropApp />
    </ToastProvider>
  );
}

function DropApp() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const meterRefs = useRef<(HTMLDivElement | null)[]>([]);
  const fpsRef = useRef<HTMLParagraphElement>(null);
  const viz = useRef<Visualizer | null>(null);
  const library = useRef(new Library()).current;
  const { toast } = useToast();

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
  const [naming, setNaming] = useState<NameAction | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string[]>(() => [`pack:${prefs.pack}`, 'lib']);

  const say = useCallback((message: string, variant: 'neutral' | 'danger' | 'success' = 'neutral') => {
    toast({ message, variant, duration: 3500 });
  }, [toast]);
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
    setExpanded(e => (e.includes(`pack:${pack}`) ? e : [...e, `pack:${pack}`]));
    if (tab.startsWith('lib:') || tab === 'ref') setTab('frame');
    const v = viz.current;
    if (!v) return;
    v.setLib(effectiveLib(d));
    void v.load(parsePreset(d[path] ?? library.files[path] ?? ''));
  }, [drafts, effectiveLib, library, tab]);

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

  const activePath = tab.startsWith('lib:') ? libPath(tab.slice(4)) : curPath;
  const activeDirty = !!activePath && drafts[activePath] !== undefined;

  const save = async () => {
    const path = activePath;
    if (!path || drafts[path] === undefined) return;
    try {
      await library.write(path, drafts[path]);
      setDrafts(d => { const n = { ...d }; delete n[path]; return n; });
      say(`saved ${path}${library.persistsToDisk ? '' : ' (browser storage)'}`, 'success');
      bump();
    } catch (e) { say(`save failed: ${(e as Error).message}`, 'danger'); }
  };

  const revert = () => {
    const path = activePath;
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
    const action = naming;
    setNaming(null);
    try {
      if (action === 'new-pack') {
        await library.write(presetPath(name, 'untitled'), serializePreset(BLANK_PRESET));
        bump();
        select(name, 'untitled');
      } else if (action === 'new-preset' || action === 'duplicate') {
        const path = presetPath(browsePack, name);
        if (path in library.files) throw new Error(`${name} already exists in ${browsePack}`);
        const text = action === 'duplicate' && curPath ? textOf(curPath) : serializePreset(BLANK_PRESET);
        await library.write(path, text);
        bump();
        select(browsePack, name);
      } else if (action === 'rename' && current) {
        const to = presetPath(current.pack, name);
        await library.rename(presetPath(current.pack, current.name), to);
        if (curPath && drafts[curPath] !== undefined) {
          setDrafts(d => { const n = { ...d, [to]: d[curPath] }; delete n[curPath]; return n; });
        }
        setCurrent({ pack: current.pack, name });
        updatePrefs({ preset: name });
        bump();
      } else if (action === 'new-lib') {
        const path = libPath(name);
        if (path in library.files) throw new Error(`lib/${name} already exists`);
        await library.write(path, `// lib/${name}.wgsl — use with #include "${name}"\n\n`);
        bump();
        setTab(`lib:${name}`);
      }
    } catch (e) { say((e as Error).message, 'danger'); }
  };

  const confirmDelete = async () => {
    const path = deleting;
    setDeleting(null);
    if (!path) return;
    await library.remove(path);
    setDrafts(d => { const n = { ...d }; delete n[path]; return n; });
    bump();
    if (path === curPath && current) {
      const list = library.presets(current.pack);
      if (list.length) select(current.pack, list[0]);
      else setCurrent(null);
    }
    if (path.startsWith('lib/')) { setTab('frame'); relink(effectiveLib(drafts)); }
    say(`deleted ${path}`);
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
        setExpanded(e => [...e, `pack:${name}`]);
        bump();
        say(`imported pack ${name}`, 'success');
      } else if (file.name.endsWith('.drop')) {
        const name = safeName(file.name.replace(/\.drop$/, ''));
        await library.write(presetPath(browsePack, name), await file.text());
        bump();
        select(browsePack, name);
      } else if (file.type.startsWith('audio/') || file.type.startsWith('video/') || /\.(mp3|flac|wav|ogg|m4a|aac|opus|webm)$/i.test(file.name)) {
        await viz.current?.audio.playFile(file);
        setAudioLabel(file.name);
      } else say(`don't know what to do with ${file.name}`, 'danger');
    } catch (e) { say((e as Error).message, 'danger'); }
  };

  // ── audio ─────────────────────────────────────────────────────────────
  const useMic = async () => {
    try { await viz.current?.audio.useMic(); setAudioLabel('Microphone'); } catch (e) { say((e as Error).message, 'danger'); }
  };
  const useTab = async () => {
    try { await viz.current?.audio.useTab(); setAudioLabel('Tab audio'); } catch (e) { say((e as Error).message, 'danger'); }
  };
  const togglePlay = () => {
    const el = viz.current?.audio.element;
    if (!el?.src) return;
    if (el.paused) void el.play(); else el.pause();
  };

  // ── keys (ignored while typing, including in the code editor) ────────
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void paneRef.current?.requestFullscreen();
  };
  useHotkeys({
    e: () => updatePrefs({ editorOpen: !prefs.editorOpen }),
    arrowright: () => step(1),
    n: () => step(1),
    arrowleft: () => step(-1),
    p: () => step(-1),
    f: toggleFullscreen,
    c: () => viz.current?.renderer.clear(),
    h: () => setOverlay(o => !o),
    space: e => { e.preventDefault(); togglePlay(); },
  });

  // ── browser tree ──────────────────────────────────────────────────────
  const ready = status === 'ready';
  const treeNodes: TreeNode[] = useMemo(() => {
    if (!ready) return [];
    const label = (text: string, path: string) => (
      <>{text}{drafts[path] !== undefined && <span className="dirty" title="unsaved">●</span>}</>
    );
    return [
      ...library.packs().map(pack => ({
        id: `pack:${pack}`,
        label: pack,
        children: library.presets(pack).map(name => ({ id: presetPath(pack, name), label: label(name, presetPath(pack, name)) })),
      })),
      { id: 'lib', label: 'shader lib', children: library.libNames().map(n => ({ id: libPath(n), label: label(n, libPath(n)) })) },
    ];
    // bump() re-renders after library writes; library itself is a stable ref
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, drafts, library.files, library.packs().join(), current]);

  const onTreeSelect = (id: string) => {
    if (id.startsWith('pack:')) updatePrefs({ pack: id.slice(5) });
    else if (id.startsWith('packs/')) {
      const [, pack, file] = id.split('/');
      select(pack, file.replace(/\.drop$/, ''));
    } else if (id.startsWith('lib/')) setTab(`lib:${id.slice(4, -5)}`);
  };

  // ── render ────────────────────────────────────────────────────────────
  const allDiags = Object.values(diags).flat();
  const tabFile = tab === 'ref' ? 'ref' : tab.startsWith('lib:') ? `lib/${tab.slice(4)}` : tab;
  const editorText = tab === 'ref' ? REFERENCE
    : tab.startsWith('lib:') ? textOf(libPath(tab.slice(4)))
    : preset?.[tab as Section] ?? '';
  const tabItems = [
    ...SECTIONS.map(s => ({
      value: s,
      label: <>{s}{diags[s]?.some(d => d.severity === 'error') && <span className="tab-err">!</span>}</>,
    })),
    ...(tab.startsWith('lib:') ? [{ value: tab, label: <>{`lib/${tab.slice(4)}`}{diags[tabFile]?.length ? <span className="tab-err">!</span> : null}</> }] : []),
    { value: 'ref', label: 'ref' },
  ];
  const deleteTarget = activePath;
  const nameInitial = naming === 'rename' ? current?.name : naming === 'duplicate' ? `${current?.name}-copy` : '';

  return (
    <div className="app" onDragOver={e => e.preventDefault()} onDrop={e => {
      e.preventDefault();
      for (const f of Array.from(e.dataTransfer.files)) void importFile(f);
    }}>
      <Splitter
        value={prefs.split * 100}
        onChange={pct => updatePrefs({ split: pct / 100 })}
        min={15}
        max={85}
        collapsed={prefs.editorOpen ? false : 'second'}
        handleLabel="Resize editor"
      >
        <div className="viz" ref={paneRef}>
          <canvas ref={canvasRef} />
          {!ready && <div className="viz-status">{status === 'loading' ? 'starting WebGPU…' : `Error: ${status}`}</div>}
          {overlay && (
            <div className="overlay">
              <Toolbar className="overlay-bar" aria-label="Preset">
                <Button size="small" variant="neutral" onClick={() => step(-1)} title="Previous (←)" aria-label="Previous preset"><ChevronLeftIcon /></Button>
                <Text as="span" size="small" mono lines={1} className="grow">{current ? `${current.pack} / ${current.name}` : '—'}</Text>
                <Button size="small" variant="neutral" onClick={() => step(1)} title="Next (→)" aria-label="Next preset"><ChevronRightIcon /></Button>
                <ToolbarSeparator />
                <Checkbox size="small" label="cycle" checked={autoCycle} onChange={e => setAutoCycle(e.target.checked)} />
                <NumberInput size="small" className="duration" aria-label="Seconds per preset" min={3} value={prefs.duration}
                  onChange={v => updatePrefs({ duration: Math.max(3, v || 30) })} />
                <Checkbox size="small" label="shuffle" checked={shuffle} onChange={e => setShuffle(e.target.checked)} />
                <ToolbarSeparator />
                <Text as="span" size="small" tone="muted" mono ref={fpsRef} />
                <Button size="small" variant="neutral" onClick={() => updatePrefs({ editorOpen: !prefs.editorOpen })} title="Toggle editor (E)">
                  {prefs.editorOpen ? 'hide editor' : 'editor'}
                </Button>
                <Button size="small" variant="neutral" href="/" target="_blank" title="Docs, in a new tab so the music keeps playing">docs</Button>
              </Toolbar>
              <Toolbar className="overlay-bar" aria-label="Audio">
                <FileButton size="small" accept="audio/*,video/*" onFiles={([f]) => void importFile(f)}>file</FileButton>
                <Button size="small" onClick={useMic}>mic</Button>
                <Button size="small" onClick={useTab} title="Share a tab with 'Share tab audio' ticked">tab</Button>
                {viz.current?.audio.kind === 'file' && (
                  <Button size="small" variant="neutral" onClick={togglePlay} title="Play/pause (Space)" aria-label={playing ? 'Pause' : 'Play'}>{playing ? <PauseIcon /> : <PlayIcon />}</Button>
                )}
                <Text as="span" size="small" tone="muted" lines={1} className="grow">{audioLabel || 'no audio — drop a file, or use mic / tab'}</Text>
                <div className="meters" aria-hidden="true">
                  {['bass', 'mid', 'treb'].map((n, i) => (
                    <div key={n} className="meter" title={n}><div ref={el => { meterRefs.current[i] = el; }} /></div>
                  ))}
                </div>
              </Toolbar>
              {viz.current?.audio.kind === 'file' && <SeekBar audio={viz.current.audio.element} />}
            </div>
          )}
        </div>

        <div className="editor">
          <Splitter defaultValue={24} min={12} max={50} collapsed={prefs.sidebar ? false : 'first'} handleLabel="Resize browser">
            <aside className="browser">
              <div className="browser-actions">
                <Dropdown trigger={<Button size="small" caret>New</Button>}>
                  <Menu>
                    <MenuItem onClick={() => setNaming('new-preset')}>Preset in {browsePack}</MenuItem>
                    <MenuItem onClick={() => setNaming('new-pack')}>Pack</MenuItem>
                    <MenuItem onClick={() => setNaming('new-lib')}>Lib file</MenuItem>
                  </Menu>
                </Dropdown>
                <Dropdown trigger={<Button size="small" caret>Edit</Button>}>
                  <Menu>
                    <MenuItem onClick={() => setNaming('rename')} disabled={!current}>Rename</MenuItem>
                    <MenuItem onClick={() => setNaming('duplicate')} disabled={!current}>Duplicate</MenuItem>
                    <MenuItem onClick={exportPack} title="Download this pack (with its lib includes) as JSON">Export pack</MenuItem>
                    <MenuDivider />
                    <MenuItem danger onClick={() => setDeleting(deleteTarget)} disabled={!deleteTarget}>Delete</MenuItem>
                  </Menu>
                </Dropdown>
                <FileButton size="small" accept=".json,.drop" onFiles={([f]) => void importFile(f)} title="Import a pack .json or a .drop preset">Import</FileButton>
              </div>
              <TreeView
                className="browser-tree"
                label="Presets and shader lib"
                nodes={treeNodes}
                expanded={expanded}
                onExpandedChange={setExpanded}
                selected={activePath}
                onSelect={onTreeSelect}
              />
              <div className="browser-foot">
                {library.persistsToDisk ? 'saving to disk (dev)' : 'saving to browser storage'} · new presets go in <b>{browsePack}</b>
              </div>
            </aside>

            <div className="editor-main">
              <Tabs
                className="editor-tabs"
                size="small"
                stretch
                tabs={tabItems}
                value={tab}
                onChange={v => setTab(v as Tab)}
                actions={
                  <>
                    <Button size="small" variant="text" onClick={() => updatePrefs({ sidebar: !prefs.sidebar })} title="Toggle browser" aria-label="Toggle browser"><MenuIcon /></Button>
                    <Button size="small" variant="neutral" onClick={revert} disabled={!activeDirty} title="Discard unsaved changes">revert</Button>
                    <Button size="small" variant={activeDirty ? 'primary' : 'default'} onClick={() => void save()} disabled={!activeDirty} title="Ctrl+S">save</Button>
                  </>
                }
              >
                {() => tab === 'ref'
                  ? <div className="reference"><Code block>{REFERENCE}</Code></div>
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
              </Tabs>
              <div className="problems" role="status">
                {allDiags.length === 0
                  ? <Text size="xSmall" tone="success" mono>✓ compiled</Text>
                  : (
                    <RowList divided={false}>
                      {allDiags.map((d, i) => (
                        <Row key={i} className="problem" onClick={() => {
                          if ((SECTIONS as readonly string[]).includes(d.file)) setTab(d.file as Section);
                          else if (d.file.startsWith('lib/')) setTab(`lib:${d.file.slice(4)}`);
                        }}>
                          <Text size="xSmall" mono>
                            <Text as="strong" size="xSmall" mono tone={d.severity === 'error' ? 'danger' : 'warning'}>{d.file}:{d.line}</Text> {d.message}
                          </Text>
                        </Row>
                      ))}
                    </RowList>
                  )}
              </div>
            </div>
          </Splitter>
        </div>
      </Splitter>

      <NameDialog
        key={naming ?? 'closed'}
        open={naming !== null}
        title={naming ? NAME_TITLES[naming] : ''}
        description={naming === 'new-preset' || naming === 'duplicate' ? `in pack “${browsePack}”` : undefined}
        initial={nameInitial ?? ''}
        onSubmit={submitName}
        onClose={() => setNaming(null)}
      />
      <AlertDialog
        open={deleting !== null}
        label={`Delete ${deleting ?? ''}?`}
        description={library.persistsToDisk ? 'This deletes the file on disk. Git still has it if it was committed.' : 'This removes it from browser storage.'}
        confirmLabel="Delete"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

/** Its own component, so the clock ticking doesn't re-render the editor. */
function SeekBar({ audio }: { audio: HTMLAudioElement }) {
  const [time, setTime] = useState({ at: audio.currentTime, length: audio.duration || 1 });
  useEffect(() => {
    const sync = () => setTime({ at: audio.currentTime, length: audio.duration || 1 });
    const events = ['timeupdate', 'durationchange', 'seeked'];
    events.forEach(e => audio.addEventListener(e, sync));
    return () => events.forEach(e => audio.removeEventListener(e, sync));
  }, [audio]);
  return (
    <Range aria-label="Position in the song" min={0} max={time.length} step={0.1} value={time.at} format={clock} tooltip="bottom"
      onChange={e => {
        // Show the new place at once: seeking takes a moment, and until then the slider would jump back.
        const at = Number(e.target.value);
        setTime(t => ({ ...t, at }));
        audio.currentTime = at;
      }} />
  );
}

function NameDialog({ open, title, description, initial, onSubmit, onClose }: {
  open: boolean; title: string; description?: string; initial: string;
  onSubmit: (v: string) => void; onClose: () => void;
}) {
  const [v, setV] = useState(initial);
  const submit = (e?: FormEvent) => { e?.preventDefault(); if (v.trim()) onSubmit(v); };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      label={title}
      description={description}
      size="small"
      footer={
        <>
          <Button variant="neutral" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => submit()} disabled={!v.trim()}>OK</Button>
        </>
      }
    >
      <form onSubmit={submit}>
        <Input autoFocus aria-label="Name" value={v} onChange={e => setV(e.target.value)} placeholder="name" />
      </form>
    </Dialog>
  );
}
