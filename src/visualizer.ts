import type { GPU } from 'ygg-engine';
import { AudioEngine } from './audio.js';
import { FrameVM } from './frameVm.js';
import { DropRenderer } from './gpu/renderer.js';
import { compileStage, type Diagnostic, type ShaderStage } from './gpu/compile.js';
import { UniformBlock, type Vec4 } from './gpu/uniforms.js';
import type { Preset, Section } from './preset.js';

export type Diagnostics = Record<string, Diagnostic[]>; // keyed by file: init/frame/warp/comp/lib/<x>

const ROAM = [0.21, 0.33, 0.47, 0.61];
const SLOW_ROAM = [0.013, 0.021, 0.034, 0.055];

export class Visualizer {
  readonly renderer: DropRenderer;
  readonly audio: AudioEngine;
  readonly vm = new FrameVM();
  private uniforms = new UniformBlock();

  private lib: Record<string, string> = {};
  private preset: Preset | null = null;
  private stageVersion: Record<ShaderStage, number> = { warp: 0, comp: 0 };
  diagnostics: Diagnostics = {};
  onDiagnostics: (d: Diagnostics) => void = () => {};

  time = 0;
  frame = 0;
  fps = 60;
  presetStart = 0;
  /** Seconds a preset shows before auto-advance; also defines `progress`. */
  duration = 30;
  autoCycle = false;
  onCycle: () => void = () => {};
  paused = false;
  renderScale = 1;
  private randPreset: Vec4 = [0, 0, 0, 0];
  private lastRuntimeError: Diagnostic | null = null;

  constructor(gpu: GPU, opts: { audioContext?: AudioContext } = {}) {
    this.audio = new AudioEngine(opts.audioContext);
    this.renderer = new DropRenderer(gpu);
    gpu.device.addEventListener('uncapturederror', e => console.error('[ygg-drop] GPU:', (e as GPUUncapturedErrorEvent).error.message));
  }

  private inputs(): Record<string, number> {
    return {
      time: this.time, fps: this.fps, frame: this.frame,
      progress: Math.min(1, (this.time - this.presetStart) / Math.max(1, this.duration)),
      ...this.audio.levels,
    };
  }

  setLib(lib: Record<string, string>) { this.lib = lib; }

  private setDiag(files: string[], diags: Diagnostic[]) {
    const next = { ...this.diagnostics };
    for (const f of files) delete next[f];
    // lib errors are attributed to whichever stage included them; clear stale ones too
    for (const k of Object.keys(next)) if (k.startsWith('lib/') && files.some(f => f === 'warp' || f === 'comp')) delete next[k];
    for (const d of diags) (next[d.file] ??= []).push(d);
    this.diagnostics = next;
    this.onDiagnostics(next);
  }

  private async compile(stage: ShaderStage, src: string, fallback: boolean) {
    const v = ++this.stageVersion[stage];
    const target = stage === 'warp' ? this.renderer.warpTarget : this.renderer.compTarget;
    let r = await compileStage(this.renderer.device, stage, src, this.lib, target);
    if (v !== this.stageVersion[stage]) return { stale: true as const };
    const diags = 'errors' in r ? r.errors : r.warnings;
    if ('errors' in r && fallback) {
      // new preset that doesn't compile: run the default stage so the screen isn't stuck on the old one
      r = await compileStage(this.renderer.device, stage, '', this.lib, target);
    }
    return { stale: false as const, pipeline: 'pipeline' in r ? r.pipeline : null, diags };
  }

  /** Load a whole preset. The feedback buffer is kept, so presets bleed into each other like MilkDrop. */
  async load(preset: Preset) {
    this.preset = { ...preset };
    this.presetStart = this.time;
    this.randPreset = [Math.random(), Math.random(), Math.random(), Math.random()];
    const jsErrors = this.vm.load(preset.init, preset.frame, this.inputs());
    if (jsErrors.length) this.vm.load('', '', this.inputs());
    this.setDiag(['init', 'frame'], jsErrors);

    const [w, c] = await Promise.all([this.compile('warp', preset.warp, true), this.compile('comp', preset.comp, true)]);
    if (w.stale || c.stale) return;
    this.renderer.setPipelines(w.pipeline, c.pipeline);
    this.setDiag(['warp', 'comp'], [...w.diags, ...c.diags]);
  }

  /** Live edit of one section. Errors keep the last good version running. */
  async update(section: Section, preset: Preset) {
    this.preset = { ...preset };
    if (section === 'init' || section === 'frame') {
      const keep = section === 'frame';
      const errs = this.vm.load(preset.init, preset.frame, this.inputs(), keep);
      this.setDiag(['init', 'frame'], errs);
      return;
    }
    const r = await this.compile(section, preset[section], false);
    if (r.stale) return;
    if (r.pipeline) this.renderer.setPipelines(section === 'warp' ? r.pipeline : null, section === 'comp' ? r.pipeline : null);
    this.setDiag([section], r.diags);
  }

  /** A lib file changed: recompile both shader stages of the current preset. */
  async relink() {
    if (!this.preset) return;
    await Promise.all([this.update('warp', this.preset), this.update('comp', this.preset)]);
  }

  resize(cssW: number, cssH: number) {
    const dpr = window.devicePixelRatio || 1;
    const canvas = this.renderer.gpu.canvas;
    canvas.width = Math.max(1, Math.floor(cssW * dpr));
    canvas.height = Math.max(1, Math.floor(cssH * dpr));
    this.renderer.resize(canvas.width * this.renderScale, canvas.height * this.renderScale);
  }

  tick(dt: number) {
    if (this.paused) return;
    this.time += dt;
    this.frame++;
    this.fps = this.fps * 0.95 + (1 / Math.max(dt, 1e-3)) * 0.05;
    this.audio.update(dt);

    if (this.autoCycle && this.time - this.presetStart > this.duration) {
      this.presetStart = this.time;
      this.onCycle();
    }

    this.vm.run(this.inputs());
    if (this.vm.runtimeError !== this.lastRuntimeError) {
      this.lastRuntimeError = this.vm.runtimeError;
      if (this.vm.runtimeError) this.setDiag(['frame'], [this.vm.runtimeError]);
    }

    const s = this.vm.state;
    const r = this.renderer;
    const u = this.uniforms;
    const t = this.time;
    u.setScalars(s);
    u.setVec4('texsize', [r.width, r.height, 1 / r.width, 1 / r.height]);
    u.setVec4('aspect', [r.width / r.height, r.height / r.width, 1, 1]);
    u.setVec4('rand_preset', this.randPreset);
    u.setVec4('rand_frame', [Math.random(), Math.random(), Math.random(), Math.random()]);
    u.setVec4('roam_cos', ROAM.map(k => 0.5 + 0.5 * Math.cos(t * k)) as Vec4);
    u.setVec4('roam_sin', ROAM.map(k => 0.5 + 0.5 * Math.sin(t * k)) as Vec4);
    u.setVec4('slow_roam_cos', SLOW_ROAM.map(k => 0.5 + 0.5 * Math.cos(t * k)) as Vec4);
    u.setVec4('slow_roam_sin', SLOW_ROAM.map(k => 0.5 + 0.5 * Math.sin(t * k)) as Vec4);

    r.render(u.data, this.audio.data, Number(s.wave_mode) || 0, Number(s.wave_additive) > 0);
  }
}
