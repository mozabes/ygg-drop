import { MOTION_DEFAULTS, Q_FIELDS } from './gpu/uniforms.js';
import type { Diagnostic } from './gpu/compile.js';

// Per-frame equations, MilkDrop style: bare assignments, no declarations.
//   zoom = 1 + 0.05*(bass_att - 1);
//   t = t + 0.01*treb;      // undeclared names start at 0 and persist
// Implemented as JS run inside `with (scope)` where the scope is a Proxy that
// claims every identifier, so nothing ever leaks to (or reads from) window.

const sigmoid = (x: number, k = 1) => 1 / (1 + Math.exp(-x * k));
const BUILTINS: Record<string, unknown> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  atan2: Math.atan2, sqrt: Math.sqrt, pow: Math.pow, abs: Math.abs, floor: Math.floor, ceil: Math.ceil,
  round: Math.round, min: Math.min, max: Math.max, exp: Math.exp, log: Math.log, log10: Math.log10,
  sign: Math.sign, hypot: Math.hypot, PI: Math.PI, TAU: Math.PI * 2, E: Math.E,
  sqr: (x: number) => x * x,
  fract: (x: number) => x - Math.floor(x),
  clamp: (x: number, a: number, b: number) => Math.min(b, Math.max(a, x)),
  mix: (a: number, b: number, t: number) => a + (b - a) * t,
  smoothstep: (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); },
  rand: (n = 1) => Math.random() * n,
  above: (a: number, b: number) => (a > b ? 1 : 0),
  below: (a: number, b: number) => (a < b ? 1 : 0),
  equal: (a: number, b: number) => (a === b ? 1 : 0),
  sigmoid,
  Math, Number, Array, Float32Array, Infinity, NaN, undefined, console,
};

type Fn = (scope: object) => void;

function compileFn(code: string): Fn {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  return new Function('__scope', `with (__scope) {\n${code}\n}`) as Fn;
}

/** Best-effort line number of an error thrown from inside a compiled function. */
function errorLine(e: unknown): number {
  const m = /<anonymous>:(\d+):(\d+)/.exec(String((e as Error)?.stack ?? ''));
  // +2 for the Function wrapper's own header lines, +1 for our `with` line
  return m ? Math.max(1, Number(m[1]) - 3) : 1;
}

export class FrameVM {
  /** Everything the preset can read or write. Persists across frames. */
  state: Record<string, unknown> = Object.create(null);
  private scope: object;
  private base: Record<string, number> = {};
  private frameFn: Fn | null = null;
  runtimeError: Diagnostic | null = null;

  constructor() {
    this.scope = new Proxy(this, {
      has: (_t, k) => typeof k === 'string',
      get: (_t, k) => {
        if (typeof k !== 'string') return undefined;
        if (k in this.state) return this.state[k];
        if (k in BUILTINS) return BUILTINS[k];
        return 0;
      },
      set: (_t, k, v) => { if (typeof k === 'string') this.state[k] = v; return true; },
    });
  }

  /**
   * Load a preset's init + frame code. Returns compile errors; on error the
   * previous frame function keeps running.
   */
  load(init: string, frame: string, inputs: Record<string, number>, keepState = false): Diagnostic[] {
    const errors: Diagnostic[] = [];
    let initFn: Fn | null = null;
    let frameFn: Fn | null = null;
    try { initFn = compileFn(init); } catch (e) { errors.push(diag('init', e)); }
    try { frameFn = compileFn(frame); } catch (e) { errors.push(diag('frame', e)); }
    if (errors.length) return errors;

    if (!keepState) {
      this.state = Object.create(null);
      Object.assign(this.state, MOTION_DEFAULTS);
      for (const q of Q_FIELDS) this.state[q] = 0;
      Object.assign(this.state, inputs);
      try { initFn!(this.scope); } catch (e) { errors.push(diag('init', e, errorLine(e))); }
      this.base = {};
      for (const k of [...Object.keys(MOTION_DEFAULTS), ...Q_FIELDS]) {
        const v = this.state[k];
        this.base[k] = typeof v === 'number' ? v : 0;
      }
    }
    this.frameFn = frameFn;
    this.runtimeError = null;
    return errors;
  }

  /** Reset motion knobs + q vars to their post-init values, write inputs, run frame code. */
  run(inputs: Record<string, number>) {
    Object.assign(this.state, this.base, inputs);
    if (!this.frameFn || this.runtimeError) return;
    try { this.frameFn(this.scope); } catch (e) { this.runtimeError = diag('frame', e, errorLine(e)); }
  }
}

function diag(file: string, e: unknown, line = 1): Diagnostic {
  return { file, line, col: 1, message: String((e as Error)?.message ?? e), severity: 'error' };
}
