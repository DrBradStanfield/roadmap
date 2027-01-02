// Clarity records every class, style and attribute, but no canvas pixels.
// Keep grades and values in masked text and draw colours on canvas.
import { useLayoutEffect, useRef, useState } from 'react';
import { statTileText } from '@roadmap/health-core/stat-tiles';
import type { Results } from './body-measures';

const SCALE = { min: 0.35, max: 0.65, line: 0.5 } as const;

// Clarity records trimmed length and surrounding whitespace. Spaces cannot hide the grade.
// Pad to the longest value with U+2060 WORD JOINER. Clarity counts it.
export const WIDTH = { grade: 8, category: 17, ratio: 4, bmi: 5, target: 8 } as const;
export const PAD = '\u2060';
export const fixed = (text: string | undefined, width: number) => (text ?? '') + PAD.repeat(Math.max(0, width - (text ?? '').length));
const GREEN = '#0B6B54';
const MINT = '#2EA894';
const AMBER = '#e0a540';
const INK = '#141c19';

function context(canvas: HTMLCanvasElement | null): { ctx: CanvasRenderingContext2D; w: number; h: number } | null {
  if (!canvas) return null;
  let ctx: CanvasRenderingContext2D | null = null;
  try { ctx = canvas.getContext('2d'); } catch { return null; }
  if (!ctx) return null;
  const w = canvas.clientWidth, h = canvas.clientHeight, dpr = window.devicePixelRatio || 1;
  if (!w || !h) return null;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

// This check clears the canvas.
export const canvasDraws = (canvas: HTMLCanvasElement | null) => context(canvas) !== null;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Pill colours are fill first, then ink.
export const PILL = { green: [GREEN, '#fff'], amber: [AMBER, INK], red: ['#b91c1c', '#fff'] } as const;

export function drawPill(canvas: HTMLCanvasElement | null, text: string, [fill, ink]: readonly [string, string], left = false): boolean {
  const c = context(canvas);
  if (!c) return false;
  const { ctx, w, h } = c;
  const font = getComputedStyle(canvas!).fontFamily || 'sans-serif';
  ctx.font = `700 14px ${font}`;
  const pw = Math.min(w, ctx.measureText(text).width + 24);
  const x = left ? 0 : w - pw;
  ctx.fillStyle = fill;
  roundRect(ctx, x, 0, pw, h, h / 2);
  ctx.fill();
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + pw / 2, h / 2 + 1);
  return true;
}

function drawScale(canvas: HTMLCanvasElement | null, ratio: number): boolean {
  const c = context(canvas);
  if (!c) return false;
  const { ctx, w, h } = c;
  const pad = 9, bar = 8, y = h / 2 - bar / 2;
  const x = (v: number) => pad + ((v - SCALE.min) / (SCALE.max - SCALE.min)) * (w - 2 * pad);
  ctx.fillStyle = MINT;
  roundRect(ctx, pad, y, x(SCALE.line) - pad, bar, bar / 2);
  ctx.fill();
  ctx.fillStyle = AMBER;
  roundRect(ctx, x(SCALE.line), y, w - pad - x(SCALE.line), bar, bar / 2);
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.fillRect(x(SCALE.line) - 1, y - 4, 2, bar + 8);
  const mx = x(Math.min(SCALE.max, Math.max(SCALE.min, ratio)));
  ctx.beginPath();
  ctx.arc(mx, h / 2, 7, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = INK;
  ctx.stroke();
  return true;
}

// Screen readers can miss a live region inserted with its content.
// The storefront hides an empty div, so use an output element.
export function ResultsView({ results }: { results: Results | null }) {
  const pill = useRef<HTMLCanvasElement>(null);
  const scale = useRef<HTMLCanvasElement>(null);
  // Visibility must depend on canvas support, never on the result.
  const [drawn, setDrawn] = useState(false);
  const whtr = results?.whtr;
  // Drawing a frame later shifts the content below the pill by a line in Chrome.
  useLayoutEffect(() => {
    if (!whtr) return;
    const ok = !!whtr.status && drawPill(pill.current, whtr.status.label, whtr.status.tone === 'normal' ? PILL.green : PILL.amber) && drawScale(scale.current, Number(whtr.value));
    setDrawn(ok);
    const canvas = scale.current;
    if (!ok || !canvas || typeof ResizeObserver === 'undefined') return;
    const resized = new ResizeObserver(() => drawScale(canvas, Number(whtr.value)));
    resized.observe(canvas);
    return () => resized.disconnect();
  }, [whtr]);

  return (
    <output className="hr-widget-results" aria-live="polite">
      {results && (
        <div className="hr-widget-res">
          {whtr && (
            <div className="hr-widget-ratio">
              <div className="hr-widget-ratio-top">
                <div>
                  <div className="hr-widget-k">Waist-to-height ratio</div>
                  <div className="hr-widget-v">{fixed(statTileText(whtr), WIDTH.ratio)}</div>
                </div>
                <canvas ref={pill} className="hr-widget-pill" aria-hidden="true" />
              </div>
              <span className={drawn ? 'hr-widget-sr' : 'hr-widget-status'}>{fixed(whtr.status?.label, WIDTH.grade)}</span>
              <canvas ref={scale} className="hr-widget-scale" aria-hidden="true" />
            </div>
          )}
          <div className="hr-widget-grid">
            {results.bmi && (
              <div>
                <div className="hr-widget-k">Body mass index (BMI)</div>
                {/* Keep blank categories and pad missing dashes so Clarity cannot tell whether a grade is present. */}
                <div className="hr-widget-s hr-widget-bmi"><span>
                  {fixed(statTileText(results.bmi), WIDTH.bmi)}{' '}
                  <span className="hr-widget-bmi-cat">
                    <span aria-hidden="true">{results.bmi.status?.label ? '– ' : `${PAD} `}</span>
                    <span className="hr-widget-status">{fixed(results.bmi.status?.label, WIDTH.category)}</span>
                  </span>
                </span></div>
              </div>
            )}
            <div>
              <div className="hr-widget-k">Target waist circumference</div>
              <div className="hr-widget-s">{fixed(results.target, WIDTH.target)}</div>
            </div>
          </div>
        </div>
      )}
    </output>
  );
}
