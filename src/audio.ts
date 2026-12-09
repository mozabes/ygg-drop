import { AUDIO_SAMPLES } from './gpu/prelude.js';

export type AudioSourceKind = 'none' | 'file' | 'mic' | 'tab' | 'node';

export interface AudioLevels {
  bass: number; mid: number; treb: number; vol: number;
  bass_att: number; mid_att: number; treb_att: number; vol_att: number;
}

const BANDS: [number, number][] = [[20, 250], [250, 4000], [4000, 16000]];

/**
 * Turns whatever is playing into the MilkDrop-style inputs:
 *  - bass/mid/treb: instantaneous band energy divided by its long-run average,
 *    so 1.0 is "normal for this track" regardless of loudness
 *  - *_att: the same, smoothed
 *  - a 512-sample waveform and a 512-bin log-frequency spectrum for shaders
 */
export class AudioEngine {
  readonly ctx: AudioContext;
  readonly analyser: AnalyserNode;
  readonly element = new Audio();
  kind: AudioSourceKind = 'none';
  label = '';

  /** [0, 512) waveform, [512, 1024) spectrum. Uploaded to the GPU as-is. */
  readonly data: Float32Array<ArrayBuffer> = new Float32Array(AUDIO_SAMPLES * 2);
  readonly levels: AudioLevels = { bass: 1, mid: 1, treb: 1, vol: 1, bass_att: 1, mid_att: 1, treb_att: 1, vol_att: 1 };

  private source: AudioNode | null = null;
  private stream: MediaStream | null = null;
  private elementSource: MediaElementAudioSourceNode;
  private time: Float32Array<ArrayBuffer> = new Float32Array(2048);
  private freq: Float32Array<ArrayBuffer>;
  private avg = [0, 0, 0];
  private longAvg = [0, 0, 0];
  private frames = 0;
  private logBins: { lo: number; hi: number }[] = [];

  /** Pass a context to listen to audio that lives in another app's graph (see `useNode`). */
  constructor(ctx: AudioContext = new AudioContext()) {
    this.ctx = ctx;
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0;
    this.freq = new Float32Array(this.analyser.frequencyBinCount);
    this.element.crossOrigin = 'anonymous';
    this.elementSource = this.ctx.createMediaElementSource(this.element);

    const nyquist = this.ctx.sampleRate / 2;
    const n = this.analyser.frequencyBinCount;
    for (let i = 0; i < AUDIO_SAMPLES; i++) {
      const f0 = 20 * Math.pow(800, i / AUDIO_SAMPLES);
      const f1 = 20 * Math.pow(800, (i + 1) / AUDIO_SAMPLES);
      const lo = Math.min(n - 1, Math.floor((f0 / nyquist) * n));
      this.logBins.push({ lo, hi: Math.max(lo, Math.min(n - 1, Math.floor((f1 / nyquist) * n))) });
    }
  }

  private disconnect() {
    // A borrowed node keeps its other outputs (the host's speakers); only our tap comes off.
    if (this.kind === 'node') this.source?.disconnect(this.analyser);
    else this.source?.disconnect();
    if (this.source === this.elementSource) this.element.pause();
    this.stream?.getTracks().forEach(t => t.stop());
    this.source = null;
    this.stream = null;
    this.kind = 'none';
    this.label = '';
  }

  async playFile(file: File | Blob, name = (file as File).name ?? 'audio') {
    this.disconnect();
    if (this.element.src.startsWith('blob:')) URL.revokeObjectURL(this.element.src);
    this.element.src = URL.createObjectURL(file);
    this.elementSource.connect(this.analyser);
    this.elementSource.connect(this.ctx.destination);
    this.source = this.elementSource;
    this.kind = 'file';
    this.label = name;
    await this.ctx.resume();
    await this.element.play();
  }

  async useMic() {
    this.disconnect();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    this.attachStream(stream, 'mic', 'Microphone');
  }

  /** Capture a browser tab's (or the system's) audio, e.g. a Spotify tab. */
  async useTab() {
    this.disconnect();
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    stream.getVideoTracks().forEach(t => t.stop());
    if (!stream.getAudioTracks().length) throw new Error('No audio track: tick "Share tab audio" in the picker.');
    this.attachStream(stream, 'tab', 'Tab audio');
  }

  private attachStream(stream: MediaStream, kind: AudioSourceKind, label: string) {
    const node = this.ctx.createMediaStreamSource(stream);
    node.connect(this.analyser); // not to destination: no feedback / double audio
    this.source = node;
    this.stream = stream;
    this.kind = kind;
    this.label = label;
    stream.getAudioTracks()[0]?.addEventListener('ended', () => this.disconnect());
    void this.ctx.resume();
  }

  /**
   * Listen to a node in the same AudioContext without routing it anywhere else: the host owns
   * playback (e.g. its own <audio> element), the visualizer only reads it.
   */
  useNode(node: AudioNode, label = 'External audio') {
    this.disconnect();
    node.connect(this.analyser);
    this.source = node;
    this.kind = 'node';
    this.label = label;
    void this.ctx.resume();
  }

  stop() { this.disconnect(); }

  /** Call once per rendered frame. */
  update(dt: number) {
    const a = this.analyser;
    a.getFloatTimeDomainData(this.time);
    a.getFloatFrequencyData(this.freq);

    // waveform: centre 512 samples of the 2048 window, lightly smoothed
    const off = (this.time.length - AUDIO_SAMPLES) >> 1;
    for (let i = 0; i < AUDIO_SAMPLES; i++) {
      const s = this.time[off + i];
      this.data[i] = this.data[i] * 0.3 + s * 0.7;
    }

    // log spectrum, dB -> 0..1
    for (let i = 0; i < AUDIO_SAMPLES; i++) {
      const { lo, hi } = this.logBins[i];
      let m = -Infinity;
      for (let b = lo; b <= hi; b++) m = Math.max(m, this.freq[b]);
      const v = Math.min(1, Math.max(0, (m + 90) / 70));
      const j = AUDIO_SAMPLES + i;
      this.data[j] = Math.max(v, this.data[j] * Math.pow(0.85, dt * 60));
    }

    // band energies
    const nyquist = this.ctx.sampleRate / 2;
    const n = this.freq.length;
    const imm = BANDS.map(([f0, f1]) => {
      const b0 = Math.floor((f0 / nyquist) * n), b1 = Math.ceil((f1 / nyquist) * n);
      let e = 0;
      for (let b = b0; b < b1; b++) e += Math.pow(10, this.freq[b] / 10); // power
      return Math.sqrt(e / Math.max(1, b1 - b0));
    });

    this.frames++;
    const k = dt * 30; // rates below are tuned per 30fps frame
    const rel: number[] = [];
    const att: number[] = [];
    for (let i = 0; i < 3; i++) {
      const rate = imm[i] > this.avg[i] ? 0.2 : 0.5;
      const r = Math.pow(rate, k);
      this.avg[i] = this.avg[i] * r + imm[i] * (1 - r);
      const lr = Math.pow(this.frames < 50 ? 0.9 : 0.992, k);
      this.longAvg[i] = this.longAvg[i] * lr + imm[i] * (1 - lr);
      const denom = Math.max(this.longAvg[i], 1e-6);
      const quiet = this.longAvg[i] < 1e-5;
      rel[i] = quiet ? 0 : Math.min(imm[i] / denom, 10);
      att[i] = quiet ? 0 : Math.min(this.avg[i] / denom, 10);
    }
    const L = this.levels;
    [L.bass, L.mid, L.treb] = rel;
    [L.bass_att, L.mid_att, L.treb_att] = att;
    L.vol = (rel[0] + rel[1] + rel[2]) / 3;
    L.vol_att = (att[0] + att[1] + att[2]) / 3;
  }
}
