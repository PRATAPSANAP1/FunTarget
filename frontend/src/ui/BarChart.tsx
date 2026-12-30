import { useEffect, useRef, useState } from 'react';
import { coins, short } from '../lib/format';

export interface Bar {
  label: string;
  value: number;
}

function niceMax(v: number) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v)!;
}

/** One series, one axis: the title names it, so there is no legend. Values are also available as a table. */
export function BarChart({ title, bars, unit }: { title: string; bars: Bar[]; unit: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);

  const H = 200;
  const left = 48;
  const bottom = 26;
  const top = 10;
  const max = niceMax(Math.max(...bars.map((b) => b.value), 0));
  const slot = (width - left) / bars.length;
  const bw = Math.min(28, Math.max(3, slot - 4));
  const y = (v: number) => top + (H - top - bottom) * (1 - v / max);
  const every = Math.ceil(56 / slot);
  const hit = active === null ? null : bars[active];

  return (
    <figure className="panel min-w-0 p-4">
      <figcaption className="font-semibold">{title}</figcaption>
      <div ref={box} className="relative mt-3" onPointerLeave={() => setActive(null)}>
        <svg width={width} height={H} role="img" aria-label={`${title}. Open the table below for exact values.`} className="block">
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={left} x2={width} y1={y(max * f)} y2={y(max * f)} stroke="#3a3122" />
              <text x={left - 8} y={y(max * f) + 4} textAnchor="end" fontSize="12" fill="#b7b0a2">
                {short(max * f)}
              </text>
            </g>
          ))}
          {bars.map((b, i) => {
            const x = left + slot * i + (slot - bw) / 2;
            const h = y(0) - y(b.value);
            const r = Math.min(4, h, bw / 2);
            return (
              <g key={b.label} onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)}>
                <rect x={left + slot * i} y={0} width={slot} height={H} fill="transparent" />
                {h > 0 && <path d={`M${x} ${y(0)}V${y(b.value) + r}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${y(0)}Z`} fill={active === i ? '#ffd76a' : '#d4af37'} />}
                {i % every === 0 && (
                  <text x={left + slot * (i + 0.5)} y={H - 6} textAnchor="middle" fontSize="12" fill="#b7b0a2">
                    {b.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {hit && (
          <div className="pointer-events-none absolute top-0 -translate-x-1/2 whitespace-nowrap rounded-lg bg-ink px-3 py-1.5 text-sm ring-1 ring-line" style={{ left: Math.min(width - 70, Math.max(70, left + slot * (active! + 0.5))) }}>
            <strong>{coins(hit.value)}</strong> {unit}
            <br />
            <span className="text-mute">{hit.label}</span>
          </div>
        )}
      </div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer py-1 text-mute">Show as table</summary>
        <table className="mt-1 w-full">
          <tbody>
            {bars.map((b) => (
              <tr key={b.label} className="border-t border-line">
                <td className="py-1">{b.label}</td>
                <td className="py-1 text-right tabular-nums">{coins(b.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
