"use client";

import { useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { date as fmtDate, num } from "@/lib/format";

export interface ChartPoint {
  ts: number; // ms UTC
  hist?: number;
  proj?: number;
}

interface Props {
  points: ChartPoint[];
  unit: string; // "billones de pesos"
  histLabel: string;
  projLabel: string;
  verticalLine?: { ts: number; label: string };
  ariaLabel: string;
}

function yearTicks(points: ChartPoint[]): number[] {
  const first = new Date(points[0].ts).getUTCFullYear();
  const last = new Date(points[points.length - 1].ts).getUTCFullYear();
  const out: number[] = [];
  for (let y = first + 1; y <= last; y++) out.push(Date.UTC(y, 0, 1));
  return out;
}

const iso = (ts: number) => new Date(ts).toISOString().slice(0, 10);

export default function SeriesChart({ points, unit, histLabel, projLabel, verticalLine, ariaLabel }: Props) {
  const [log, setLog] = useState(false);
  return (
    <figure className="chart" role="img" aria-label={ariaLabel}>
      <div className="chart-tools">
        <label>
          <input type="checkbox" checked={log} onChange={(e) => setLog(e.target.checked)} /> Escala logarítmica
        </label>
        <span className="legend">
          <span className="swatch solid" /> {histLabel}
          <span className="swatch dotted" /> {projLabel}
        </span>
      </div>
      <div className="chart-box">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 8, right: 16, bottom: 4, left: 8 }}>
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis
              dataKey="ts"
              type="number"
              scale="time"
              domain={["dataMin", "dataMax"]}
              ticks={yearTicks(points)}
              tickFormatter={(t: number) => String(new Date(t).getUTCFullYear())}
              stroke="var(--muted)"
            />
            <YAxis
              scale={log ? "log" : "linear"}
              domain={log ? ["auto", "auto"] : [0, "auto"]}
              allowDataOverflow
              tickFormatter={(v: number) => num(v, v < 10 ? 1 : 0)}
              stroke="var(--muted)"
              width={52}
            />
            <Tooltip
              labelFormatter={(t) => fmtDate(iso(Number(t)))}
              formatter={(v, name) => [`${num(Number(v), 2)} ${unit}`, name === "hist" ? histLabel : projLabel]}
              contentStyle={{ background: "var(--panel)", border: "1px solid var(--line)", color: "var(--fg)" }}
            />
            {verticalLine && (
              <ReferenceLine
                x={verticalLine.ts}
                stroke="var(--accent-2)"
                strokeDasharray="2 3"
                label={(props: { viewBox?: { x?: number; y?: number } }) => (
                  <text x={(props.viewBox?.x ?? 0) + 6} y={(props.viewBox?.y ?? 0) + 14} fill="var(--accent-2)" fontSize={12}>
                    {verticalLine.label}
                  </text>
                )}
              />
            )}
            <Line type="monotone" dataKey="hist" stroke="var(--accent)" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="proj" stroke="var(--accent)" strokeWidth={2} strokeDasharray="6 5" dot={false} connectNulls={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption>Eje vertical en {unit}.</figcaption>
    </figure>
  );
}
