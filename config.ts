import type { ModelParams } from "@/lib/model";

/** Parametros del modelo. Todos se muestran en la pagina. */
export const PARAMS: ModelParams = {
  anchorFx: 42.54,
  anchorMonth: "2019-07",
  pasoDate: "2019-08-11",
  horizon: "2027-12",
  horizonDate: "2027-12-31",
  baseSeriesId: 71,
  m2SeriesId: 109,
  remStat: "median",
  t0Criterion: "lastCompleteMonth",
  tamarInterpolation: "linear",
};

/** Series del BCRA (API de Estadisticas Monetarias v4.0). */
export const BCRA = {
  baseUrl: "https://api.bcra.gob.ar/estadisticas/v4.0",
  series: {
    base: { id: 71, categoria: "Series.xlsm", descripcion: "Base monetaria" },
    baseControl: { id: 15, categoria: "Principales Variables", descripcion: "Base monetaria" },
    m2: { id: 109, categoria: "Series.xlsm", descripcion: "M2" },
    fx: { id: 5, categoria: "Principales Variables", descripcion: "Tipo de cambio mayorista de referencia" },
    tamar: { id: 44, categoria: "Principales Variables", descripcion: "Tasa de interes TAMAR de bancos privados" },
    inflation: { id: 27, categoria: "Principales Variables", descripcion: "Inflacion mensual" },
  },
  /** Primera fecha de las series diarias que baja la app (necesaria para julio 2019) */
  since: "2019-07-01",
} as const;

export const SOURCES = {
  remPage: "https://www.bcra.gob.ar/relevamiento-expectativas-mercado-rem/",
  remBase: "https://www.bcra.gob.ar",
  treasury:
    "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value_month=",
  dolarapi: "https://dolarapi.com/v1/dolares",
} as const;
