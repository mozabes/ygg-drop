// The visualizer without the editor, for other apps (YggMe's music player). It renders the
// bundled packs onto a canvas you give it and listens to an AudioNode you give it; your app
// keeps playing the audio. Import it from source: `ygg-drop/embed`.
import { createLoop, initWebGPU } from 'ygg-engine';
import { parsePreset } from './preset.js';
import { Visualizer } from './visualizer.js';

const files = import.meta.glob(['../packs/**/*.drop', '../lib/*.wgsl'], {
  eager: true, query: '?raw', import: 'default',
}) as Record<string, string>;

const presets: Record<string, string> = {};
const lib: Record<string, string> = {};
for (const [path, text] of Object.entries(files)) {
  const p = /\/packs\/([^/]+)\/([^/]+)\.drop$/.exec(path);
  const l = /\/lib\/([^/]+)\.wgsl$/.exec(path);
  if (p) presets[`${p[1]}/${p[2]}`] = text;
  else if (l) lib[l[1]] = text;
}

export interface DropOptions {
  /** The context `source` lives in. */
  audioContext: AudioContext;
  /** What to visualize. It's tapped, never re-routed. */
  source: AudioNode;
  /** "pack/name"; default is a random one. */
  preset?: string;
  /** Seconds before moving to the next preset; 0 stays put. Default 30. */
  cycle?: number;
}

export interface Drop {
  /** Every preset, as "pack/name". */
  readonly presets: string[];
  readonly preset: string;
  /** Called when the preset changes, by you or by the cycle. */
  onPreset: (name: string) => void;
  setPreset(name: string): Promise<void>;
  next(): Promise<void>;
  prev(): Promise<void>;
  /** CSS pixels; the canvas is sized for the device pixel ratio. */
  resize(width: number, height: number): void;
  destroy(): void;
}

/** Throws if WebGPU isn't available (Chrome/Edge only). */
export async function mountDrop(canvas: HTMLCanvasElement, opts: DropOptions): Promise<Drop> {
  const gpu = await initWebGPU(canvas);
  const viz = new Visualizer(gpu, { audioContext: opts.audioContext });
  viz.setLib(lib);
  viz.audio.useNode(opts.source, 'YggMe');
  const names = Object.keys(presets).sort();
  let current = opts.preset && presets[opts.preset] ? opts.preset : names[Math.floor(Math.random() * names.length)];

  const drop: Drop = {
    presets: names,
    get preset() { return current; },
    onPreset: () => {},
    async setPreset(name) {
      if (!presets[name]) return;
      current = name;
      drop.onPreset(name);
      await viz.load(parsePreset(presets[name]));
    },
    next: () => drop.setPreset(names[(names.indexOf(current) + 1) % names.length]),
    prev: () => drop.setPreset(names[(names.indexOf(current) - 1 + names.length) % names.length]),
    resize: (w, h) => viz.resize(w, h),
    destroy() {
      loop.stop();
      viz.audio.stop();
      gpu.device.destroy();
    },
  };

  viz.duration = opts.cycle ?? 30;
  viz.autoCycle = viz.duration > 0;
  viz.onCycle = () => void drop.next();
  await viz.load(parsePreset(presets[current]));

  const loop = createLoop();
  loop.tick.add(dt => viz.tick(dt));
  loop.start();
  return drop;
}
