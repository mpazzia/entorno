import { Suspense } from "react";
import ComparisonChart from "@/components/ComparisonChart";
import SeriesChart from "@/components/SeriesChart";
import { date, dateTimeAr, month, num, pct, pctPoints, signedPct, billones } from "@/lib/format";
import { getSnapshot } from "@/lib/latest";
import { lastObs } from "@/lib/model";
import type { Snapshot } from "@/lib/snapshot";
import { chartPoints, dateToTs, deltaVsBase } from "@/lib/view";

export default function Page() {
  return (
    <main>
      <Suspense fallback={<p className="muted">Cargando datos…</p>}>
        <Content />
      </Suspense>
    </main>
  );
}

async function Content() {
  const snap = await getSnapshot();
  if (!snap) {
    return (
      <>
        <p className="eyebrow">Entorno Económico, EMBA Capital, Grupo 3</p>
        <h1>Tipo de cambio de equilibrio de Argentina a fin de 2027</h1>
        <div className="notice">
          Todavía no hay datos guardados. La tarea programada <code>actualizar-tc</code> los genera; se puede correrla a mano con{" "}
          <code>vercel schedules invoke actualizar-tc</code> o, en local, con <code>npm run update:local</code>.
        </div>
      </>
    );
  }
  return <Report s={snap} />;
}

function Report({ s }: { s: Snapshot }) {
  const r = s.result;
  const ccl = s.comparison.find((c) => c.key === "ccl");
  return (
    <>
      <p className="eyebrow">Entorno Económico, EMBA Capital, Grupo 3</p>
        <h1>Tipo de cambio de equilibrio de Argentina a fin de 2027</h1>
      <p className="sub">
        Enfoque monetario del curso de Entorno Económico (Fanelli y Sturzenegger, UdeSA), traído a valor de hoy con la paridad
        descubierta de tasas de interés y comparado con las cotizaciones del día.
      </p>

      {s.notices.length > 0 && (
        <div className="notice" role="status">
          <strong>Avisos</strong>
          <ul>
            {s.notices.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}

      {/* 1. Resultado */}
      <h2 id="resultado">1. Resultado</h2>
      {s.horizonExpired || !r ? (
        <div className="notice">
          <strong>Horizonte vencido.</strong> El mes ancla ya alcanzó el horizonte configurado ({month(s.params.horizon)}). Definí un horizonte nuevo en{" "}
          <code>config.ts</code>.
        </div>
      ) : (
        <>
          <div className="cards">
            <div className="card">
              <div className="label">Equilibrio a {month(s.params.horizon)}</div>
              <div className="value">$ {num(r.eqFxHorizon, 0)}</div>
              <div className="note">pesos por dólar, razón M2 de {num(r.m2Ratio, 2)} veces la de {month(s.params.anchorMonth)}</div>
            </div>
            <div className="card">
              <div className="label">Equilibrio a valor de hoy ({date(s.valuationDate)})</div>
              <div className="value">$ {num(r.eqFxToday, 0)}</div>
              <div className="note">factor de descuento {num(r.discountFactor, 4)} por paridad descubierta</div>
            </div>
            {ccl && (
              <div className="card">
                <div className="label">Brecha del contado con liquidación contra el equilibrio de hoy</div>
                <div className={`value ${ccl.gap < 0 ? "neg" : "pos"}`}>{signedPct(ccl.gap)}</div>
                <div className="note">
                  CCL $ {num(ccl.price, 2)} al {date(ccl.asOf)}. Negativo: el mercado cotiza por debajo del equilibrio calculado.
                </div>
              </div>
            )}
          </div>
          <p>
            REM usado: <strong>{month(s.rem.editionYm)}</strong>
            {s.rem.isNew && <span className="badge">nuevo REM</span>}, publicado el {date(s.rem.publishedDate)} (relevamiento al{" "}
            {date(s.rem.forecastDate)}; estadístico: {s.params.remStat === "median" ? "mediana" : "promedio del Top 10"}). Última actualización:{" "}
            {dateTimeAr(s.generatedAt)} (hora de Buenos Aires).
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th className="text">Insumo</th>
                  <th>Último dato usado</th>
                  <th className="text">Estado</th>
                </tr>
              </thead>
              <tbody>
                <tr><td className="text">Base monetaria (serie 71)</td><td>{date(lastObs(s.series.base).date)}</td><td className="text">BCRA</td></tr>
                <tr><td className="text">M2 (serie 109)</td><td>{date(lastObs(s.series.m2).date)}</td><td className="text">BCRA</td></tr>
                <tr><td className="text">Mayorista Com. A 3500 (serie 5)</td><td>{date(lastObs(s.series.fx).date)}</td><td className="text">BCRA</td></tr>
                {s.sources.map((x) => (
                  <tr key={x.source}>
                    <td className="text">{x.source}</td>
                    <td>{date(x.asOf)}</td>
                    <td className="text">{x.ok ? "actualizada" : `desactualizada desde ${date(x.staleSince)}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {r && (
        <>
          {/* 2. Base monetaria */}
          <h2 id="base">2. Base monetaria y su senda de emisión</h2>
          <p>
            La base crece a la inflación que espera el REM desde el mes ancla actual ({month(r.t0)}) hasta {month(s.params.horizon)}
            (base real constante). Línea vertical: PASO del {date(s.params.pasoDate)}.
          </p>
          <SeriesChart
            points={chartPoints(s.series.base, r.levels, "base")}
            unit="billones de pesos"
            histLabel="Base monetaria diaria"
            projLabel="Proyección mensual"
            verticalLine={{ ts: dateToTs(s.params.pasoDate), label: "PASO" }}
            ariaLabel="Base monetaria diaria desde julio de 2019 y su proyección mensual hasta diciembre de 2027"
          />
          <div className="table-wrap">
            <table>
              <thead><tr><th className="text">Concepto</th><th>Valor</th></tr></thead>
              <tbody>
                <tr><td className="text">Base en {month(r.t0)} (promedio de {r.base0Source.n} datos diarios)</td><td>{num(billones(r.base0), 2)} billones</td></tr>
                <tr><td className="text">Último dato diario ({date(r.lastBase.date)})</td><td>{num(billones(r.lastBase.value), 2)} billones</td></tr>
                <tr><td className="text">Base proyectada a {month(s.params.horizon)}</td><td>{num(billones(r.baseHorizon), 2)} billones</td></tr>
                <tr><td className="text">Aumento proyectado de la base</td><td>{pct(r.baseGrowthPct, 1)}</td></tr>
                <tr><td className="text">Emisión proyectada</td><td>{num(billones(r.baseEmission), 2)} billones de pesos</td></tr>
              </tbody>
            </table>
          </div>

          {/* 3. M2 */}
          <h2 id="m2">3. M2</h2>
          <SeriesChart
            points={chartPoints(s.series.m2, r.levels, "m2")}
            unit="billones de pesos"
            histLabel="M2 diario"
            projLabel="Proyección mensual"
            verticalLine={{ ts: dateToTs(s.params.pasoDate), label: "PASO" }}
            ariaLabel="M2 diario desde julio de 2019 y su proyección mensual hasta diciembre de 2027"
          />
          <p>
            Supuesto implícito: el multiplicador M2/base se mantiene constante desde {month(r.t0)}, de modo que M2<sub>m</sub> = M2<sub>t0</sub> × (B<sub>m</sub> / B<sub>t0</sub>).
            M2 en {month(s.params.horizon)}: <strong>{num(billones(r.m2Horizon), 2)} billones</strong>. Razón M2<sub>{s.params.horizon}</sub> / M2<sub>{s.params.anchorMonth}</sub> ={" "}
            <strong>{num(r.m2Ratio, 2)}</strong> (M2 de {month(s.params.anchorMonth)}: promedio de {r.m2Anchor.n} días hábiles, {num(r.m2Anchor.mean, 1)} millones de pesos).
          </p>

          {/* 4. Paso a paso */}
          <h2 id="calculo">4. Cálculo paso a paso</h2>
          <p className="muted small">Cada número con su fórmula y su fuente, para reproducirlo en una planilla.</p>
          <div className="steps">
            <div className="step">
              <h3>a. Ancla y M2 de julio 2019</h3>
              <dl className="kv">
                <dt>Ancla (parámetro)</dt><dd>{num(r.anchorFxParam, 2)} $/USD</dd>
                <dt>Ancla recalculada desde la API</dt>
                <dd>{num(r.anchorFxRecomputed.mean, 4)} $/USD (promedio de {r.anchorFxRecomputed.n} observaciones de julio 2019, serie 5, Com. A 3500)</dd>
                <dt>M2 de {month(s.params.anchorMonth)}</dt><dd>{num(r.m2Anchor.mean, 1)} millones de pesos (serie 109, {r.m2Anchor.n} días hábiles)</dd>
                <dt>M2 en t0 = {month(r.t0)}</dt>
                <dd>{num(r.m20, 1)} millones de pesos ({r.t0Criterion === "lastCompleteMonth" ? `promedio de ${r.m20Source.n} datos diarios del mes` : `promedio de los últimos ${r.m20Source.n} datos`}); último dato diario {date(r.lastM2.date)}: {num(r.lastM2.value, 0)}</dd>
              </dl>
            </div>

            <div className="step">
              <h3>b. Inflación esperada hasta {month(s.params.horizon)}</h3>
              <div className="formula">F_pi = producto de (1 + pi_m), m = t0+1 … {s.params.horizon} = {num(r.inflation.factor, 6)}</div>
              <div className="table-wrap">
                <table>
                  <thead><tr><th className="text">Mes</th><th>Inflación mensual</th><th className="text">Origen</th><th>Base proyectada (billones)</th><th>M2 proyectado (billones)</th></tr></thead>
                  <tbody>
                    {r.inflation.months.map((m, i) => (
                      <tr key={m.ym}>
                        <td className="text">{month(m.ym)}</td>
                        <td>{pctPoints(m.pct, 3)}</td>
                        <td className="text">{m.source === "realized" ? "INDEC (serie 27)" : m.source === "rem" ? "REM mensual" : "reparto geométrico de la inflación anual del REM"}</td>
                        <td>{num(billones(r.levels[i].base), 2)}</td>
                        <td>{num(billones(r.levels[i].m2), 2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="small muted">
                Inflación anual esperada por el REM: {Object.entries(s.rem.median.inflationAnnual).map(([y, v]) => `${y}: ${pctPoints(v, 2)}`).join("; ")}.
                Los meses de {s.params.horizon.slice(0, 4)} que el REM no cubre mes a mes reciben ((1 + pi_anual) / P)^(1/k) - 1, con P el producto de los meses ya cubiertos del año.
              </p>
            </div>

            <div className="step">
              <h3>f. Equilibrio a {month(s.params.horizon)}</h3>
              <div className="formula">E_eq({s.params.horizon}) = {num(s.params.anchorFx, 2)} × M2_{s.params.horizon} / M2_{s.params.anchorMonth} = {num(s.params.anchorFx, 2)} × {num(r.m2Horizon, 1)} / {num(r.m2Anchor.mean, 1)} = {num(r.eqFxHorizon, 2)}</div>
            </div>

            <div className="step">
              <h3>g. Valor presente por paridad descubierta de tasas</h3>
              <div className="formula">E_eq(hoy) = E_eq({s.params.horizon}) × (1 + i_USD)^tau / Factor_ARS</div>
              <dl className="kv">
                <dt>Fecha de valuación y horizonte</dt><dd>{date(r.valuationDate)} a {date(s.params.horizonDate)}: {r.tauDays} días, tau = {num(r.tauYears, 4)} años</dd>
                <dt>Tasa internacional</dt>
                <dd>
                  Rendimiento par del Tesoro de EE.UU. al {date(r.usd.curveDate)}, interpolado linealmente a {num(r.tauYears, 3)} años entre {r.usd.lower.label} ({num(r.usd.lower.yieldPct, 2)}%) y {r.usd.upper.label} ({num(r.usd.upper.yieldPct, 2)}%) = {num(r.usd.parYieldPct, 4)}% bond-equivalent
                </dd>
                <dt>i_USD efectiva anual</dt><dd>(1 + y/2)² - 1 = {pct(r.usd.effectiveAnnual, 4)}</dd>
                <dt>Capitalización en dólares</dt><dd>(1 + i_USD)^tau = {num(r.usdFactor, 6)}</dd>
                <dt>Factor_ARS</dt><dd>{num(r.ars.factor, 6)} ({r.ars.totalDays} días)</dd>
                <dt>TAMAR efectiva anual implícita del camino</dt><dd>{pct(r.arsEffectiveAnnual, 2)}</dd>
                <dt>Factor de descuento total</dt><dd>{num(r.usdFactor, 6)} / {num(r.ars.factor, 6)} = {num(r.discountFactor, 6)}</dd>
                <dt>E_eq(hoy)</dt><dd><strong>{num(r.eqFxToday, 2)}</strong> $/USD</dd>
              </dl>
              <div className="table-wrap">
                <table>
                  <thead><tr><th className="text">Mes</th><th>TNA (%)</th><th>TEM (%) = TNA × 30/365</th><th>Días</th><th>(1 + TEM)^(días/30)</th><th className="text">Origen</th></tr></thead>
                  <tbody>
                    {r.ars.rows.map((x) => (
                      <tr key={x.ym}>
                        <td className="text">{month(x.ym)}</td>
                        <td>{num(x.tna, 3)}</td>
                        <td>{num(x.tem * 100, 3)}</td>
                        <td>{x.days}</td>
                        <td>{num(x.factor, 6)}</td>
                        <td className="text">{x.kind === "rem" ? "REM" : x.kind === "interpolated" ? "interpolada linealmente" : x.kind === "held-constant" ? "constante tras el último punto" : "constante antes del primer punto"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="small muted">
                Los puntos de TAMAR del REM incluyen el valor de {month("2027-11")} (&quot;próx. 12 meses&quot;) y el de {month("2027-12")}; se usan todos tal como el REM los publica.
              </p>
            </div>
          </div>

          {/* 5. Comparación */}
          <h2 id="comparacion">5. Comparación con las cotizaciones del día</h2>
          <ComparisonChart
            bars={[
              { name: "Equilibrio de hoy", value: r.eqFxToday, kind: "eq" },
              { name: `Equilibrio a ${month(s.params.horizon)}`, value: r.eqFxHorizon, kind: "eq" },
              ...s.comparison.map((c) => ({ name: c.label, value: c.price, kind: "quote" as const })),
            ]}
          />
          <div className="table-wrap">
            <table>
              <thead><tr><th className="text">Cotización</th><th>Precio de venta ($)</th><th>Fecha</th><th>Brecha = mercado / E_eq(hoy) - 1</th><th>Internalizado = (E - 42,54) / (E_eq - 42,54)</th><th className="text">Fuente</th></tr></thead>
              <tbody>
                {s.comparison.map((c) => (
                  <tr key={c.key}>
                    <td className="text">{c.label}</td>
                    <td>{num(c.price, 2)}</td>
                    <td>{date(c.asOf)}</td>
                    <td className={c.gap < 0 ? "neg" : "pos"}>{signedPct(c.gap)}</td>
                    <td>{pct(c.internalized, 1)}</td>
                    <td className="text">{c.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted">
            La comparación homogénea es con el mayorista Com. A 3500, porque el ancla de {num(s.params.anchorFx, 2)} también es mayorista. Si el mayorista de dolarapi y el de la serie 5 difieren, se muestran los dos.
          </p>

          {/* 6. Sensibilidad */}
          <h2 id="sensibilidad">6. Sensibilidad</h2>
          <div className="table-wrap">
            <table>
              <thead><tr><th className="text">Variante</th><th>E_eq({s.params.horizon})</th><th>E_eq(hoy)</th><th>Cambio contra el caso base</th></tr></thead>
              <tbody>
                {s.sensitivity.map((x) => {
                  const d = deltaVsBase(s.sensitivity, x.label);
                  return (
                    <tr key={x.label}>
                      <td className="text">{x.label}</td>
                      <td>{num(x.eqFxHorizon, 2)}</td>
                      <td>{num(x.eqFxToday, 2)}</td>
                      <td>{d === null || x.label === "Caso base" ? "caso base" : signedPct(d, 2)}</td>
                    </tr>
                  );
                })}
                <tr>
                  <td className="text">REM: promedio del Top 10</td>
                  <td>{s.resultTop10 ? num(s.resultTop10.eqFxHorizon, 2) : "no calculable"}</td>
                  <td>{s.resultTop10 ? num(s.resultTop10.eqFxToday, 2) : "no calculable"}</td>
                  <td>{s.resultTop10 ? signedPct(s.resultTop10.eqFxToday / r.eqFxToday - 1, 2) : ""}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {s.top10Unavailable && <p className="small muted">Top 10: {s.top10Unavailable}</p>}

          {/* 7. Supuestos */}
          <h2 id="supuestos">7. Supuestos y limitaciones</h2>
          <ul>
            <li>Los pasos b a d no cambian el resultado: como la base crece a la inflación esperada y el multiplicador queda fijo, M2<sub>{s.params.horizon}</sub> = M2<sub>t0</sub> × F_pi. La base solo aporta el gráfico.</li>
            <li>El modelo supone que julio de 2019 era un equilibrio y que desde entonces no cambiaron la demanda real de dinero ni el tipo de cambio real. No ajusta por la inflación de EE.UU. acumulada desde 2019.</li>
            <li>Base real y multiplicador constantes desde t0 hasta {month(s.params.horizon)}.</li>
            <li>
              La paridad descubierta no incluye prima de riesgo cambiario ni riesgo país. La TAMAR es una tasa mayorista de depósitos. Con tau cercano a un año, según el cálculo de esta página,{" "}
              {(() => {
                const up = deltaVsBase(s.sensitivity, "TAMAR esperada +2 puntos");
                const down = deltaVsBase(s.sensitivity, "TAMAR esperada -2 puntos");
                return up !== null && down !== null
                  ? `dos puntos más de TAMAR esperada cambian E_eq(hoy) ${signedPct(up, 2)} y dos puntos menos lo cambian ${signedPct(down, 2)}, es decir alrededor de ${num(Math.abs(up) * 50, 1)}% por punto.`
                  : "un punto más de TAMAR esperada baja E_eq(hoy) alrededor de 1%.";
              })()}
            </li>
            <li>Estacionalidad: la demanda de dinero sube en julio y en diciembre por el aguinaldo, así que la elección de t0 mueve el resultado (la tabla de sensibilidad lo muestra).</li>
            <li>Según su definición, la serie 109 incluye depósitos del sector público, que pueden moverse por operaciones del Tesoro sin relación con la demanda privada de dinero.</li>
            <li>
              La sensibilidad con t0 = últimos 30 días reemplaza el nivel de base y M2 por el promedio de los últimos 30 días calendario, pero mantiene la inflación desde el último mes completo; la ventana se superpone en parte con ese primer mes, así que sobreestima levemente el nivel.
            </li>
          </ul>
          <details>
            <summary>Definición de M2 (serie 109), tal como la informa el BCRA</summary>
            <blockquote>{s.methodology.m2}</blockquote>
            <p className="small muted">Verificado: la serie 109 coincide con billetes y monedas en poder del público + cuentas corrientes + cajas de ahorro (series 67, 85 y 86) en todas las fechas comparadas.</p>
          </details>

          {/* Parámetros */}
          <h2 id="parametros">Parámetros</h2>
          <div className="table-wrap">
            <table>
              <tbody>
                <tr><td className="text">Ancla del tipo de cambio</td><td>{num(s.params.anchorFx, 2)} $/USD</td></tr>
                <tr><td className="text">Mes ancla</td><td>{s.params.anchorMonth}</td></tr>
                <tr><td className="text">Fecha de las PASO</td><td>{date(s.params.pasoDate)}</td></tr>
                <tr><td className="text">Horizonte</td><td>{s.params.horizon} (fecha {date(s.params.horizonDate)})</td></tr>
                <tr><td className="text">Series del BCRA</td><td>base {s.params.baseSeriesId}, M2 {s.params.m2SeriesId}</td></tr>
                <tr><td className="text">Estadístico del REM</td><td>{s.params.remStat === "median" ? "mediana" : "promedio del Top 10"}</td></tr>
                <tr><td className="text">Criterio de t0</td><td>{s.params.t0Criterion === "lastCompleteMonth" ? "último mes completo" : "últimos 30 días"}</td></tr>
                <tr><td className="text">Interpolación de la TAMAR</td><td>lineal en TNA</td></tr>
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* 8. Historial */}
      <h2 id="historial">8. Historial por edición del REM</h2>
      {s.history.length === 0 ? (
        <p className="muted">Todavía no hay ediciones registradas.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th className="text">Edición del REM</th><th>Publicada</th><th>Valuación</th><th>E_eq({s.params.horizon})</th><th>E_eq(hoy)</th><th>CCL ese día</th></tr></thead>
            <tbody>
              {s.history.map((h) => (
                <tr key={h.editionYm}>
                  <td className="text">{month(h.editionYm)}</td>
                  <td>{date(h.publishedDate)}</td>
                  <td>{date(h.valuationDate)}</td>
                  <td>{num(h.eqFxHorizon, 2)}</td>
                  <td>{num(h.eqFxToday, 2)}</td>
                  <td>{h.ccl === null ? "sin dato" : `${num(h.ccl, 2)} (${date(h.cclAsOf)})`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <footer>
        Fuentes: BCRA (Estadísticas Monetarias v4.0 y REM), Tesoro de EE.UU. (curva par diaria), dolarapi.com. Modelo de uso académico, no es una recomendación de inversión.
      </footer>
    </>
  );
}
