"use client";

import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { num } from "@/lib/format";

export interface Bar3 {
  name: string;
  value: number;
  kind: "eq" | "quote";
}

export default function ComparisonChart({ bars }: { bars: Bar3[] }) {
  return (
    <figure className="chart" role="img" aria-label="Barras horizontales: equilibrio de hoy, equilibrio a fin de 2027 y cotizaciones del día">
      <div className="chart-box" style={{ height: 60 + bars.length * 44 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={bars} layout="vertical" margin={{ top: 4, right: 64, bottom: 4, left: 8 }}>
            <XAxis type="number" domain={[0, "dataMax"]} tickFormatter={(v: number) => num(v, 0)} stroke="var(--muted)" />
            <YAxis type="category" dataKey="name" width={190} stroke="var(--muted)" tick={{ fill: "var(--fg)", fontSize: 13 }} />
            <Tooltip
              formatter={(v) => [`$ ${num(Number(v), 2)}`, "Tipo de cambio"]}
              contentStyle={{ background: "var(--panel)", border: "1px solid var(--line)", color: "var(--fg)" }}
              cursor={{ fill: "var(--grid)" }}
            />
            <Bar dataKey="value" isAnimationActive={false}>
              {bars.map((b) => (
                <Cell key={b.name} fill={b.kind === "eq" ? "var(--accent)" : "var(--quote)"} />
              ))}
              <LabelList dataKey="value" position="right" formatter={(v) => num(Number(v), 0)} fill="var(--fg)" />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption>Pesos por dólar. Azul: equilibrio del modelo. Gris: cotizaciones de mercado.</figcaption>
    </figure>
  );
}
