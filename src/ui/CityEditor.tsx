import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { mountEditorCanvas, type EditorCanvas } from '../editor/editorCanvas';
import { createEditor, type Brush, type Tool } from '../editor/editorStore';
import { AREA_PAINTS, LANDMARK_PAINTS, paintColor } from '../editor/paints';
import { generateCity } from '../sim/city/generateCity';
import { blankPlan, MAX_GRID, MIN_GRID, planFromCity, type CityPlan } from '../sim/city/plan';
import { loadPlan, saveCityChoice, savePlan } from '../state/cityPlanStorage';

/**
 * The map editor (?editor): design your own city on a grid, then drive it.
 * Your work is saved in this browser after every change.
 */

const TOOLS: ReadonlyArray<{ tool: Tool; label: string; key: string; help: string }> = [
  {
    tool: 'roads',
    label: 'Roads',
    key: 'R',
    help: 'Click a street to remove it. Click a dashed line to put a street back.',
  },
  {
    tool: 'blocks',
    label: 'Join blocks',
    key: 'J',
    help: 'Drag across squares to join them into one big block. Click a big block to split it.',
  },
  {
    tool: 'paint',
    label: 'Paint',
    key: 'P',
    help: 'Pick something below, then click or drag over blocks to place it.',
  },
];

function startingPlan(): CityPlan {
  return loadPlan(window.localStorage) ?? planFromCity(generateCity(1));
}

export default function CityEditor() {
  const editor = useMemo(
    () => createEditor(startingPlan(), (plan) => savePlan(window.localStorage, plan)),
    [],
  );
  const plan = useStore(editor.store, (s) => s.plan);
  const tool = useStore(editor.store, (s) => s.tool);
  const brush = useStore(editor.store, (s) => s.brush);
  const check = useStore(editor.store, (s) => s.check);
  const canUndo = useStore(editor.store, (s) => s.past.length > 0);
  const canRedo = useStore(editor.store, (s) => s.future.length > 0);
  const [size, setSize] = useState(plan.cols);
  const mapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<EditorCanvas | null>(null);

  useEffect(() => {
    const container = mapRef.current;
    if (!container) return;
    const view = mountEditorCanvas(container, editor);
    canvasRef.current = view;
    return () => view.dispose();
  }, [editor]);

  // Keyboard shortcuts: tools, and undo/redo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) editor.redo();
        else editor.undo();
        return;
      }
      const match = TOOLS.find((t) => t.key.toLowerCase() === e.key.toLowerCase());
      if (match && !e.metaKey && !e.ctrlKey) editor.setTool(match.tool);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editor]);

  const ready = check.city !== null;
  const drive = (): void => {
    saveCityChoice(window.localStorage, 'mine');
    window.location.href = window.location.pathname;
  };
  const newBlank = (): void =>
    editor.setPlan({ ...blankPlan(size, size, plan.seed), name: plan.name });
  const newRandom = (): void => {
    // A new seed for a fresh random city; the city itself is built from the seeded RNG.
    const seed = Math.floor(Math.random() * 1_000_000);
    const city = generateCity(seed);
    editor.setPlan({ ...planFromCity(city), name: plan.name });
    setSize(16);
  };

  return (
    <div className="editor">
      <aside className="editor-panel">
        <header>
          <a className="editor-back" href={window.location.pathname}>
            ← Back
          </a>
          <h1>Map editor</h1>
          <input
            className="editor-name"
            value={plan.name}
            aria-label="City name"
            maxLength={60}
            onChange={(e) => editor.setPlan({ ...plan, name: e.target.value }, false)}
          />
        </header>

        <section>
          <h2>Tool</h2>
          <div className="choices">
            {TOOLS.map((t) => (
              <button
                key={t.tool}
                type="button"
                className={tool === t.tool ? 'choice selected' : 'choice'}
                title={`Shortcut: ${t.key}`}
                onClick={() => editor.setTool(t.tool)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <p className="editor-help">{TOOLS.find((t) => t.tool === tool)?.help}</p>
        </section>

        <section>
          <h2>Areas</h2>
          <div className="palette">
            {AREA_PAINTS.map((p) => (
              <PaintButton
                key={p.paint}
                brush={p.paint}
                selected={tool === 'paint' && brush === p.paint}
                label={p.label}
                hint={p.hint}
                swatch={paintColor(p.paint)}
                onPick={(b) => editor.setBrush(b)}
              />
            ))}
            <PaintButton
              brush="auto"
              selected={tool === 'paint' && brush === 'auto'}
              label="Automatic"
              hint="Let the city decide"
              swatch="repeating-linear-gradient(45deg, #ccc 0 4px, #eee 4px 8px)"
              onPick={(b) => editor.setBrush(b)}
            />
          </div>
        </section>

        <section>
          <h2>Landmarks</h2>
          <div className="palette">
            {LANDMARK_PAINTS.map((p) => (
              <PaintButton
                key={p.paint}
                brush={p.paint}
                selected={tool === 'paint' && brush === p.paint}
                label={p.label}
                hint={p.hint}
                icon={p.icon}
                onPick={(b) => editor.setBrush(b)}
              />
            ))}
          </div>
        </section>

        <section className={ready ? 'editor-status ok' : 'editor-status bad'}>
          {ready ? (
            <p>Ready to drive. The car can reach every street and find a place to park.</p>
          ) : (
            <>
              <p>Fix these before driving (shown in red on the map):</p>
              <ul>
                {check.problems.map((p) => (
                  <li key={p.kind + p.message}>{p.message}</li>
                ))}
              </ul>
            </>
          )}
        </section>

        <div className="editor-row">
          <button
            type="button"
            className="choice"
            disabled={!canUndo}
            onClick={() => editor.undo()}
          >
            Undo
          </button>
          <button
            type="button"
            className="choice"
            disabled={!canRedo}
            onClick={() => editor.redo()}
          >
            Redo
          </button>
          <button type="button" className="choice" onClick={() => canvasRef.current?.fit()}>
            Fit map
          </button>
        </div>

        <section>
          <h2>Start over</h2>
          <div className="editor-row">
            <button type="button" className="choice" onClick={newBlank}>
              Empty grid
            </button>
            <label className="editor-size">
              <select value={size} onChange={(e) => setSize(Number(e.target.value))}>
                {Array.from({ length: MAX_GRID - MIN_GRID + 1 }, (_, k) => MIN_GRID + k).map(
                  (n) => (
                    <option key={n} value={n}>
                      {n} × {n}
                    </option>
                  ),
                )}
              </select>
            </label>
            <button type="button" className="choice" onClick={newRandom}>
              Random city
            </button>
          </div>
          <p className="editor-help">Undo brings your old city back.</p>
        </section>

        <button type="button" className="start" disabled={!ready} onClick={drive}>
          Drive this city
        </button>
      </aside>
      <div className="editor-map" ref={mapRef} />
    </div>
  );
}

function PaintButton({
  brush,
  selected,
  label,
  hint,
  swatch,
  icon,
  onPick,
}: {
  brush: Brush;
  selected: boolean;
  label: string;
  hint: string;
  swatch?: string;
  icon?: string;
  onPick: (brush: Brush) => void;
}) {
  return (
    <button
      type="button"
      className={selected ? 'paint selected' : 'paint'}
      title={hint}
      onClick={() => onPick(brush)}
    >
      {icon ? (
        <span className="paint-icon">{icon}</span>
      ) : (
        <span className="paint-swatch" style={{ background: swatch }} />
      )}
      <span>{label}</span>
    </button>
  );
}
