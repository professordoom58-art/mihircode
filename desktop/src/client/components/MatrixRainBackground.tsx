import React, { useEffect, useRef } from 'react';

const FONT_SIZE = 13;
const COLUMN_WIDTH = 16;
const STEP_MS = 55;
const DIGITS = '0123456789';

/**
 * Atmospheric Matrix-style number rain for the Matrix UI theme.
 * Rendered behind the app chrome; skipped entirely for other themes.
 */
export default function MatrixRainBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = 0;
    let height = 0;
    let columns = 0;
    let drops: number[] = [];
    let frame = 0;
    let last = 0;

    const sizeToViewport = () => {
      const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.font = `${FONT_SIZE}px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textBaseline = 'top';
      columns = Math.ceil(width / COLUMN_WIDTH);
      drops = Array.from({ length: columns }, () => Math.random() * -height);
    };

    const draw = () => {
      ctx.fillStyle = 'rgba(22, 23, 20, 0.12)';
      ctx.fillRect(0, 0, width, height);

      for (let column = 0; column < columns; column += 1) {
        const x = column * COLUMN_WIDTH;
        const y = drops[column];
        if (y > -FONT_SIZE) {
          ctx.fillStyle = 'rgba(163, 190, 140, 0.22)';
          ctx.fillText(DIGITS[Math.floor(Math.random() * DIGITS.length)], x, y);

          if (Math.random() > 0.94) {
            ctx.fillStyle = 'rgba(184, 212, 160, 0.42)';
            ctx.fillText(DIGITS[Math.floor(Math.random() * DIGITS.length)], x, y - FONT_SIZE);
          }
        }

        drops[column] = y > height + Math.random() * 120 ? Math.random() * -height * 0.9 : y + FONT_SIZE;
      }
    };

    const drawStatic = () => {
      ctx.fillStyle = 'rgba(22, 23, 20, 0.12)';
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = 'rgba(163, 190, 140, 0.16)';
      for (let column = 0; column < columns; column += 1) {
        const x = column * COLUMN_WIDTH;
        const rows = 2 + Math.floor(Math.random() * 5);
        for (let row = 0; row < rows; row += 1) {
          const y = Math.random() * height;
          ctx.fillText(DIGITS[Math.floor(Math.random() * DIGITS.length)], x, y);
        }
      }
    };

    const tick = (time: number) => {
      if (document.hidden) {
        frame = 0;
        return;
      }
      if (time - last >= STEP_MS) {
        last = time;
        draw();
      }
      frame = window.requestAnimationFrame(tick);
    };

    const start = () => {
      if (reduceMotion || frame) return;
      last = 0;
      frame = window.requestAnimationFrame(tick);
    };

    const stop = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
    };

    const onVisibility = () => {
      if (document.hidden) stop();
      else start();
    };

    const onResize = () => {
      sizeToViewport();
      if (reduceMotion) drawStatic();
    };

    sizeToViewport();
    if (reduceMotion) drawStatic();
    else start();

    const observer = new ResizeObserver(onResize);
    observer.observe(document.documentElement);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stop();
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      data-matrix-rain="true"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 select-none"
    />
  );
}
