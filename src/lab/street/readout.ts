import {
  ENVIRONMENT_MODES,
  QUALITY_NAMES,
  REFLECTION_MODES,
  type EnvironmentMode,
  type QualityName,
  type ReflectionMode,
} from './quality';

/**
 * The lab's on-screen panel: live performance numbers and the switches being
 * compared. Plain DOM (no React) because it's updated several times a second from
 * the render loop, and it's lab-only.
 */

export interface LabNumbers {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  gpuMB: number;
  labMB: number;
  totalMB: number;
  loadSeconds: number;
  width: number;
  height: number;
  pixelRatio: number;
}

export interface LabControls {
  quality: QualityName;
  reflections: ReflectionMode;
  environment: EnvironmentMode;
  rain: boolean;
  paused: boolean;
}

export class Readout {
  readonly dom = document.createElement('div');
  private readonly numbers = document.createElement('pre');

  constructor(initial: LabControls, onChange: (controls: LabControls) => void) {
    const controls = { ...initial };
    Object.assign(this.dom.style, {
      position: 'fixed',
      top: '12px',
      left: '12px',
      padding: '10px 12px',
      background: 'rgba(8, 8, 14, 0.72)',
      color: '#e8e6f0',
      font: '12px/1.45 ui-monospace, Menlo, monospace',
      borderRadius: '8px',
      zIndex: '10',
      minWidth: '230px',
      userSelect: 'none',
    } satisfies Partial<CSSStyleDeclaration>);
    this.numbers.style.margin = '0 0 8px';
    this.numbers.textContent = 'Loading street…';

    const row = (label: string, input: HTMLElement) => {
      const el = document.createElement('label');
      Object.assign(el.style, {
        display: 'flex',
        justifyContent: 'space-between',
        gap: '8px',
        margin: '3px 0',
      });
      el.append(label, input);
      return el;
    };
    const select = <T extends string>(options: readonly T[], value: T, set: (v: T) => void) => {
      const el = document.createElement('select');
      for (const o of options) el.add(new Option(o, o, o === value, o === value));
      el.addEventListener('change', () => {
        set(el.value as T);
        onChange({ ...controls });
      });
      return el;
    };
    const check = (value: boolean, set: (v: boolean) => void) => {
      const el = document.createElement('input');
      el.type = 'checkbox';
      el.checked = value;
      el.addEventListener('change', () => {
        set(el.checked);
        onChange({ ...controls });
      });
      return el;
    };

    const hint = document.createElement('div');
    hint.textContent = 'Drag to look around · C: chase camera';
    hint.style.opacity = '0.6';
    hint.style.marginTop = '6px';
    this.dom.append(
      this.numbers,
      row(
        'quality',
        select(QUALITY_NAMES, controls.quality, (v) => (controls.quality = v)),
      ),
      row(
        'reflections',
        select(REFLECTION_MODES, controls.reflections, (v) => (controls.reflections = v)),
      ),
      row(
        'environment',
        select(ENVIRONMENT_MODES, controls.environment, (v) => (controls.environment = v)),
      ),
      row(
        'rain',
        check(controls.rain, (v) => (controls.rain = v)),
      ),
      row(
        'pause car',
        check(controls.paused, (v) => (controls.paused = v)),
      ),
      hint,
    );
    document.body.appendChild(this.dom);
  }

  show(n: LabNumbers): void {
    const k = (x: number) => (x >= 1000 ? `${(x / 1000).toFixed(1)}k` : String(x));
    this.numbers.textContent = [
      `fps          ${n.fps.toFixed(0).padStart(4)}   (${n.frameMs.toFixed(1)} ms CPU)`,
      `draw calls   ${String(n.drawCalls).padStart(4)}`,
      `triangles    ${k(n.triangles).padStart(6)}`,
      `GPU memory  ~${n.gpuMB.toFixed(0)} MB`,
      `  geometries ${n.geometries}, textures ${n.textures}`,
      `download     ${n.labMB.toFixed(1)} MB assets`,
      `             ${n.totalMB.toFixed(1)} MB everything`,
      `load time    ${n.loadSeconds.toFixed(1)} s`,
      `canvas       ${n.width}×${n.height} @${n.pixelRatio.toFixed(2)}`,
    ].join('\n');
  }

  dispose(): void {
    this.dom.remove();
  }
}
