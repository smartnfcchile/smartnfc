# Automatización centralizada DMC UV

Estado (04-12-2026): integración DMC **activa en producción sin planificador**. La caché nacional se inicializó con una única consulta manual autorizada (22 estaciones). El planificador cada 15 minutos está preparado y **no activo**: requiere autorización y confirmar con la DMC las condiciones de uso (frecuencia admitida, límites y términos del servicio).

## Diseño

- Ruta: `GET /api/cron/dmc-uv`, mismo patrón que `/api/cron/local-reports` (`Authorization: Bearer <CRON_SECRET>`, comparación en tiempo constante, respuestas sin detalles del proveedor). Sin `SMARTNFC_DMC_UV_AUTO=1` responde 404; con un secreto ausente o incorrecto, 401.
- Reutiliza `ingestDmcUv()` y la caché nacional `DmcUvSnapshot` (fila única). Sin cambios de esquema ni migraciones.
- Una consulta nacional por intervalo, sin importar empresas, campañas ni trabajadores: el bloqueo `pg_try_advisory_xact_lock` y `attemptedAt` deciden quién consulta; las demás llamadas responden `throttled`. Las landings públicas solo leen la caché.
- Intervalo: `SMARTNFC_DMC_UV_INTERVAL_MINUTES` (por defecto 15; mínimo 15; máximo 1440). Valores inválidos vuelven a 15. Se respeta estrictamente, sin tolerancia, entre consultas manuales y automáticas.
- Ante fallos (red, HTTP distinto de 200, JSON inválido, credenciales ausentes) se conservan las últimas mediciones; el intento queda registrado y no se reintenta antes del siguiente intervalo.
- Mediciones vencidas: la landing marca como "NO ACTUALIZADO" toda lectura con más de 30 minutos (`dmcQuality`).
- Credenciales solo en el servidor: `SMARTNFC_DMC_USER` y `SMARTNFC_DMC_TOKEN` (Sensitive, solo Production; nunca `NEXT_PUBLIC_*`).

## Variables (Production)

| Variable | Valor | Estado |
|---|---|---|
| `SMARTNFC_DMC_UV` | `1` | configurada |
| `SMARTNFC_DMC_UV_AUTO` | `1` | configurada (ruta habilitada, protegida por `CRON_SECRET`) |
| `SMARTNFC_DMC_UV_INTERVAL_MINUTES` | sin definir (= 15) | — |
| `CRON_SECRET` | Sensitive | configurada |
| `SMARTNFC_DMC_USER`, `SMARTNFC_DMC_TOKEN` | Sensitive | configuradas |

## Planificador: Vercel Cron Jobs (plan Pro confirmado)

El equipo `smartnfcchiles-projects` está en plan **Pro**. Se usa Vercel Cron Jobs (disponible en general) sobre la ruta existente, sin cambios de código. Se prefirió a Vercel Schedules (beta) por estabilidad productiva; Vercel migrará los `crons` a Schedules más adelante sin cambios de comportamiento esperados.

```json
"crons": [{ "path": "/api/cron/dmc-uv", "schedule": "*/15 * * * *" }]
```

- Vercel llama por `GET` con `Authorization: Bearer <CRON_SECRET>`, que es lo que la ruta exige.
- Solo se ejecuta en el despliegue de producción. Fusionar el bloque `crons` en `main` lo activa.
- Sin reintentos; un duplicado o solapamiento ocasional lo absorben el bloqueo y `attemptedAt` (una sola consulta por intervalo).
- Apagado de emergencia: deshabilitar Cron Jobs en el panel del proyecto, o retirar `SMARTNFC_DMC_UV_AUTO` y redesplegar.

### Desfase del planificador (jitter) y vigencia

- En Pro la ejecución ocurre dentro del minuto programado y solo se retrasa: una ejecución de las 10:15 arranca entre 10:15:00 y 10:16:00.
- Con el intervalo estricto de 15 minutos, la ejecución siguiente se omite (`throttled`) cuando su desfase es menor que el de la anterior: ocurre en alrededor de la mitad de los casos. El intervalo efectivo entre consultas queda entre 15 y 30 minutos, unos 22 minutos en promedio, y las consultas DMC reales bajan a unas 64 al día.
- Efecto en la vigencia: la antigüedad de una lectura suma el intervalo efectivo y el retraso de publicación de la DMC. Con huecos de 30 minutos, algunas lecturas superarán el umbral de 30 minutos y se mostrarán como "NO ACTUALIZADO" hasta la consulta siguiente. Es el comportamiento seguro esperado: nunca se presenta una lectura vencida como vigente.
- Si se requiere una cadencia cercana a 15 minutos exactos sin relajar el control, la alternativa es medir el intervalo por franja programada en vez de por hora real. Requiere un cambio de código y aprobación; no está implementada.

## Costos adicionales (intervalo de 15 minutos)

- Vercel Cron Jobs: sin cargo propio por ejecución en Pro. Cada ejecución es una invocación de función, facturada como Functions (invocaciones, CPU activa y memoria aprovisionada), que Pro cobra bajo demanda y descuenta del crédito mensual de uso.
- Volumen: 96 invocaciones al día (unas 2.900 al mes), de pocos segundos, casi todo espera de red. Costo estimado: inferior a 1 USD al mes, cubierto por el crédito mensual de Pro.
- Neon: dos transacciones breves por intervalo sobre una sola fila. Si la base productiva ya tiene tráfico continuo, el costo adicional es casi nulo. Si quedara inactiva por períodos, cada ejecución la despierta: el impacto depende del plan Neon y de su tiempo de suspensión, y debe revisarse en la consola de Neon.
- DMC: hasta 96 consultas nacionales al día (unas 64 efectivas por el desfase). Tráfico saliente limitado a 8 MB por respuesta.

## Activación del planificador (requiere autorización)

1. Confirmar con la DMC la frecuencia admitida y las condiciones de uso.
2. Fusionar en `main` el PR de `ops/uv30-dmc-cron` (bloque `crons` en `vercel.json`). El despliegue productivo activa el cron.
3. Verificar en el panel (Settings → Cron Jobs) la tarea `/api/cron/dmc-uv` y, en los registros, respuestas `updated` y `throttled` sin errores.
4. Desactivar si hace falta desde el panel, o retirando `SMARTNFC_DMC_UV_AUTO` y redesplegando.

## Pronóstico oficial diario DMC (dato principal)

- **Fuente:** `https://archivos.meteochile.gob.cl/portaldmc/meteochile/clima1/pronradUV.js`, el archivo público que alimenta el mapa DMC "Pronóstico UV exclusivo para día despejado" (modelo TUV). No requiere credenciales.
  - Es un recurso del portal y no una API documentada. Pendiente: conformidad de la DMC para leerlo de forma automática, citándola como fuente.
- **Contenido:**
  - 74 localidades.
  - Índice UV máximo diario con decimales, para los tres días siguientes a la fecha de generación (cabecera `/* meteoweb … AAAAMMDD */`).
  - La DMC lo regenera hacia las 23:40 de Chile.
- **Lectura:** el JavaScript se lee solo como texto, con expresiones regulares acotadas, y nunca se ejecuta.
  - "Domingo 13" se resuelve como la única fecha entre la generación +1 y +3 que coincide en día del mes y en día de la semana; así se cubren los cambios de mes, de año y los años bisiestos.
  - Si hay cualquier inconsistencia (formato, duplicados, fuera de horizonte, menos de 50 localidades o más de 512 KB), se descarta el archivo completo y se conserva lo guardado.
- **Vigencia:** solo se muestra el valor de la fecha actual de cada localidad:
  - `America/Santiago`;
  - `America/Coyhaique` (Aysén, UTC-3 permanente);
  - `America/Punta_Arenas` (Magallanes y Antártica);
  - `Pacific/Easter`.
  - Si el teléfono no reconoce `America/Coyhaique`, se usa UTC-3 fijo.
  - Nunca se muestra el valor de ayer ni el de mañana.
- **Redondeo:**
  - **Evidencia:** la función `muestrainfo(codigo)` de `https://archivos.meteochile.gob.cl/portaldmc/localJS/js/otrosPronosticos/renderClimatologiaRadUv.js`, revisada el 14-12-2026, que arma la tabla de cada localidad en el mapa oficial.
    - Aplica `Math.round` al valor.
    - Muestra 11 cuando el resultado es 11 o más, y 1 cuando es 0.
    - Clasifica como Extremo (> 10), Muy alto (> 7), Alto (> 5), Medio (> 2) y Bajo.
    - Indica "protección extra" desde 8 y "protección normal" de 3 a 7.
  - **SmartNFC aplica lo mismo:** muestra el entero, "11+" desde 11 y la etiqueta "Moderado" de la escala OMS en lugar de "Medio".
  - El valor decimal original de la DMC se guarda y se muestra.
- **Almacenamiento:**
  - Tabla propia `DmcUvForecast`, con una fila nacional `id = 1` (JSON `{ generatedOn, fetchedAt, entries[] }`), creada por la migración aditiva `20261214090000_dmc_uv_forecast`.
  - `DmcUvSnapshot` (mediciones observadas) no cambia.
  - Por cada localidad y fecha manda la generación más reciente. Los días futuros quedan como respaldo, y los anteriores a ayer se eliminan.
- **Descarga:** dentro del mismo cron `/api/cron/dmc-uv`, como paso independiente, con su propio bloqueo (`745102, 31`).
  - Una descarga correcta por día de Chile, desde las 00:30.
  - Si falla, a lo sumo un intento por hora.
  - Un único reintento si se cierra la conexión, solo antes de descargar.
  - Un fallo del pronóstico no afecta a las mediciones, ni al revés.
- **Interruptor:** `SMARTNFC_DMC_UV_FORECAST=1` activa la lectura en la landing y la descarga diaria. Sin él, la landing y el cron funcionan exactamente como antes. **No activar hasta tener la conformidad de la DMC.**
- **Localidades:** `lib/soluciones/dmc-uv-forecast-localities.ts`.
  - Aeródromos: coordenadas del aeródromo según el código OACI (fuente: OurAirports).
  - Pueblos y sitios: coordenadas aproximadas de la localidad, con un margen de unos ±3 km.
  - El radio de 35 km es un criterio técnico interno de representatividad, no una exigencia normativa.
- **Localidad de referencia por campaña:** campo opcional `forecastCode` del bloque `uv-dmc`. Es permanente y no requiere cargas diarias.
  - Se aplica por defecto.
  - Solo la reemplaza una acción explícita del trabajador: elegir una localidad o tocar "Usar mi ubicación". La página no localiza al trabajador automáticamente.
