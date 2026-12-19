import { useEffect, useRef, useState } from 'react';
import { Button, Heading, Text } from '@mozabes/ygg-ui';
import { mountDrop, type Drop } from '../src/embed';

/**
 * The visualizer itself, running behind the title. It listens to a quiet synthetic beat that is
 * tapped but never played (browsers only start audio after a click or key, so until then the
 * presets move on time alone). Without WebGPU the hero is a still gradient.
 */
function beat(ac: AudioContext): { node: AudioNode; stop: () => void } {
  const out = ac.createGain();
  const kick = ac.createOscillator();
  kick.frequency.value = 52;
  const kg = ac.createGain();
  kg.gain.value = 0;
  kick.connect(kg).connect(out);
  kick.start();
  for (const f of [196, 247, 294, 392]) {
    const o = ac.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = f;
    const g = ac.createGain();
    g.gain.value = 0.04;
    o.connect(g).connect(out);
    o.start();
  }
  const pulse = () => {
    const t = ac.currentTime;
    kg.gain.cancelScheduledValues(t);
    kg.gain.setValueAtTime(1, t);
    kg.gain.exponentialRampToValueAtTime(0.01, t + 0.35);
  };
  const timer = setInterval(pulse, 480);
  return { node: out, stop: () => clearInterval(timer) };
}

export function Hero() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [preset, setPreset] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ac = new AudioContext();
    const wake = () => void ac.resume();
    addEventListener('pointerdown', wake, { once: true });
    addEventListener('keydown', wake, { once: true });
    let live: Drop | null = null;
    let gone = false;
    const synth = beat(ac);
    const ro = new ResizeObserver(() => live?.resize(canvas.clientWidth, canvas.clientHeight));
    mountDrop(canvas, { audioContext: ac, source: synth.node, preset: 'retro/demo-plasma', cycle: 12 })
      .then((d) => {
        if (gone) return d.destroy();
        live = d;
        d.onPreset = setPreset;
        setPreset(d.preset);
        d.resize(canvas.clientWidth, canvas.clientHeight);
        ro.observe(canvas);
        setDrop(d);
      })
      .catch(() => setFailed(true));
    return () => {
      gone = true;
      ro.disconnect();
      live?.destroy();
      synth.stop();
      void ac.close();
    };
  }, []);

  return (
    <header className="hero" data-failed={failed || undefined}>
      <canvas ref={canvasRef} className="hero-canvas" aria-hidden="true" />
      <div className="hero-copy">
        <Heading level={1} className="hero-title">
          ygg-drop
        </Heading>
        <Text size="2xLarge" tone="strong" className="hero-lede">
          A music visualizer you program while it plays.
        </Text>
        <Text size="large" className="hero-sub">
          Feedback shaders in the MilkDrop tradition, on WebGPU. A preset is a few lines of JavaScript that turn
          audio into motion, plus two WGSL shaders, and the picture changes as you type.
        </Text>
        <div className="hero-actions">
          <Button href="/player/" variant="primary" size="large" pill>
            Open the player
          </Button>
          <Button href="https://github.com/mozabes/ygg-drop" target="_blank" variant="default" size="large" pill>
            GitHub
          </Button>
        </div>
      </div>
      {drop && (
        <div className="hero-now">
          <Text size="small" tone="muted">
            Playing
          </Text>
          <Text size="small" mono tone="strong">
            {preset}
          </Text>
          <Button size="small" variant="text" onClick={() => void drop.prev()} aria-label="Previous preset">
            ‹
          </Button>
          <Button size="small" variant="text" onClick={() => void drop.next()} aria-label="Next preset">
            ›
          </Button>
        </div>
      )}
      {failed && (
        <Text size="small" tone="muted" className="hero-now">
          This browser has no WebGPU, so the live preview is off. ygg-drop needs Chrome or Edge.
        </Text>
      )}
    </header>
  );
}
