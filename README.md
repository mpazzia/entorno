# Tipo de cambio de equilibrio de Argentina a fin de 2027

Aplicación Next.js (App Router, TypeScript) que calcula el tipo de cambio de equilibrio de diciembre de 2027 con el enfoque monetario del curso Entorno Económico (Fanelli y Sturzenegger, UdeSA), lo trae a valor presente por paridad descubierta de tasas y lo compara con las cotizaciones de hoy. Se recalcula sola cuando el BCRA publica un REM nuevo.

Producción: https://entorno-ochre.vercel.app

## Cómo funciona

1. Ancla: promedio de julio de 2019 de la serie 5 del BCRA (Com. A 3500), 42,54 $/USD.
2. Esa fecha tiene la misma razón M2 / M2 de julio 2019 que el horizonte: `E_eq(2027-12) = 42,54 x M2_2027-12 / M2_2019-07`.
3. M2 de diciembre de 2027 se proyecta con la base monetaria (serie 71) creciendo a la inflación esperada, con multiplicador M2/base constante desde t0 (último mes completo).
4. Camino de inflación, por prioridad: realizada (serie 27), REM mensual, spread geométrico del REM anual.
5. Valor presente: `E_eq(hoy) = E_eq(2027-12) x (1 + i_USD)^tau / Factor_ARS`, con `Factor_ARS` armado con la TAMAR esperada del REM (interpolación lineal en TNA, `TEM = TNA x 30/365`) y `i_USD` de la curva par del Tesoro de EE.UU. interpolada linealmente al plazo `tau`.
6. Comparación contra mayorista (serie 5), minorista, MEP y CCL (dolarapi, precio de venta). `brecha = E_mercado / E_eq - 1`.

La página muestra todo con su fórmula y su fuente (sección "Cálculo paso a paso") y un análisis de sensibilidad.

## Limitaciones conocidas

- Variante REM Top 10: el Top 10 no publica la inflación anual de 2027 (solo 2026 y "próximos 12 meses"). Con la regla de prioridad del camino de inflación, esa variante queda "no calculable". Se decidió no aproximarla con el dato a 12 meses.
- La TAMAR esperada del REM no es monótona (nov-27 = 26,0, dic-27 = 22,45). Se usan todos los puntos publicados.

## Arquitectura

| Pieza | Archivo |
| --- | --- |
| Modelo puro (sin red ni fechas implícitas) | `lib/model.ts` |
| Parámetros | `config.ts` |
| Conectores con timeout, reintentos y validación zod | `lib/sources/*.ts`, `lib/http.ts` |
| Orquestador de la actualización (idempotente) | `lib/snapshot.ts` |
| Almacenamiento (Vercel Blob privado, o `.data/` en local) | `lib/store.ts` |
| Página (lee solo `snapshots/latest.json`, nunca llama a las fuentes) | `app/page.tsx`, `lib/latest.ts` |
| Tarea programada | `app/api/actualizar-tc/route.ts`, `vercel.json` |
| Fixtures con respuestas reales de las fuentes | `fixtures/` |

Almacenamiento en Blob: `snapshots/latest.json`, `snapshots/rem-AAAA-MM.json` (una por edición del REM) y `raw/<corrida>/...` (respuestas crudas de cada corrida). No hay política de retención de `raw/`.

## Correr en local

```bash
npm install
npm run update:local   # baja las fuentes y escribe .data/snapshots/latest.json
npm run dev            # http://localhost:3000
```

Sin credenciales de Blob, el almacenamiento cae a la carpeta `.data/` (ignorada por git). En Vercel, si falta Blob, la tarea de actualización falla a propósito (en lugar de guardar en un disco efímero) y la página queda sin datos.

Si tu red obliga a pasar por un proxy HTTP, Node no lo usa por defecto: ejecutá con `NODE_USE_ENV_PROXY=1`. Es solo para entornos así, no hace falta en una máquina normal.

## Variables de entorno

| Variable | Uso |
| --- | --- |
| `BLOB_STORE_ID` (OIDC) o `BLOB_READ_WRITE_TOKEN` | Acceso al store de Blob. Las pone Vercel al conectar el store al proyecto (`vercel blob create-store entorno-data --access private`). Para usarlas en local: `vercel env pull .env.local`. |

No hay claves de las fuentes: BCRA, Tesoro y dolarapi son públicas. Nunca desactives la verificación TLS (`NODE_TLS_REJECT_UNAUTHORIZED=0`); si una fuente falla por cadena de certificados, agregá la cadena faltante.

## Forzar una actualización

Con la CLI de Vercel logueada y el proyecto linkeado:

```bash
vercel schedules invoke actualizar-tc
```

Los resultados de cada corrida se ven con `vercel schedules executions list actualizar-tc` y `vercel logs`. La tarea es idempotente por `executionId`. Si una fuente falla, se usa el último dato guardado y la página muestra un aviso con la fuente vencida.

## Programación

`vercel.json` define una única tarea, `actualizar-tc`, con destino de función privada (`handleSchedule` de `@vercel/schedules`, trigger `schedule/v1beta`), cron `17 11,19 * * 1-5` en zona `America/Argentina/Buenos_Aires`. En el plan Hobby Vercel agrega hasta 15 minutos de jitter. Las tareas estáticas nuevas quedan activas en producción e inactivas en preview.

## Cambiar parámetros

Todo está en `config.ts`: ancla (`anchorFx`, `anchorMonth`), horizonte (`horizon`, `horizonDate`), series del BCRA, estadístico del REM (`remStat`), criterio de t0 e interpolación. Después de cambiar algo, `npm test` y `npm run update:local`.

## Tests

```bash
npm test             # unitarios y de fixtures, sin red
npm run test:live    # RUN_LIVE=1, golpea las fuentes reales
```

## Despliegue

```bash
vercel deploy --yes          # preview (el primer deploy de un proyecto nuevo va a producción)
vercel deploy --prod
```

El proyecto no tiene integración con Git: los despliegues se hacen por CLI.

## Aviso

Modelo de uso académico. No es una recomendación de inversión.
