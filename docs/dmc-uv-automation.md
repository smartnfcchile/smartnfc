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

## Planificador: Vercel Schedules (plan Pro confirmado)

El equipo `smartnfcchiles-projects` está en plan **Pro**. Se usa Vercel Schedules con un destino `path` sobre la ruta existente, sin cambios de código (sintaxis vigente, `docs/vercel-dmc-uv.example.json`):

```json
"schedules": {
  "dmc-uv-refresh": { "schedule": "*/15 * * * *", "path": "/api/cron/dmc-uv", "requestMethod": "GET" }
}
```

- Vercel envía `Authorization: Bearer <CRON_SECRET>` en cada llamada a un destino `path`.
- `requestMethod: "GET"` es obligatorio: el valor por defecto es `POST` y la ruta solo exporta `GET`.
- Un schedule estático nuevo queda **activo en producción** al desplegar. Agregarlo a `vercel.json` equivale a activarlo.
- Las ejecuciones no se reintentan. Pueden duplicarse o solaparse ocasionalmente; el bloqueo y `attemptedAt` lo absorben (una sola consulta por intervalo).
- Mantener el nombre `dmc-uv-refresh` estable: renombrarlo crea otro schedule.

### Desfase del planificador (jitter) y vigencia

- En Pro el desfase es de 1 a 15 minutos, por defecto 1 minuto, y solo retrasa: una ejecución programada a las 10:15 arranca entre 10:15:00 y 10:16:00. No se admite 0.
- Con el intervalo estricto de 15 minutos, la ejecución siguiente se omite (`throttled`) cuando su desfase es menor que el de la anterior: ocurre en alrededor de la mitad de los casos. El intervalo efectivo entre consultas queda entre 15 y 30 minutos, unos 22 minutos en promedio, y las consultas DMC reales bajan a unas 64 al día.
- Efecto en la vigencia: la antigüedad de una lectura suma el intervalo efectivo y el retraso de publicación de la DMC. Con huecos de 30 minutos, algunas lecturas superarán el umbral de 30 minutos y se mostrarán como "NO ACTUALIZADO" hasta la consulta siguiente. Es el comportamiento seguro esperado: nunca se presenta una lectura vencida como vigente.
- Si se requiere una cadencia cercana a 15 minutos exactos sin relajar el control, la alternativa es medir el intervalo por franja programada en vez de por hora real. Requiere un cambio de código y aprobación; no está implementada.

## Costos adicionales (intervalo de 15 minutos)

- Vercel Schedules: sin cargo propio por ejecución en Pro. Cada ejecución es una invocación de función, facturada como Functions (invocaciones, CPU activa y memoria aprovisionada), que Pro cobra bajo demanda y descuenta del crédito mensual de uso.
- Volumen: 96 invocaciones al día (unas 2.900 al mes), de pocos segundos, casi todo espera de red. Costo estimado: inferior a 1 USD al mes, cubierto por el crédito mensual de Pro.
- Neon: dos transacciones breves por intervalo sobre una sola fila. Si la base productiva ya tiene tráfico continuo, el costo adicional es casi nulo. Si quedara inactiva por períodos, cada ejecución la despierta: el impacto depende del plan Neon y de su tiempo de suspensión, y debe revisarse en la consola de Neon.
- DMC: hasta 96 consultas nacionales al día (unas 64 efectivas por el desfase). Tráfico saliente limitado a 8 MB por respuesta.

## Activación del planificador (requiere autorización)

1. Confirmar con la DMC la frecuencia admitida y las condiciones de uso.
2. Agregar el bloque `schedules` a `vercel.json` mediante un PR revisado y fusionarlo. El despliegue productivo activa el schedule.
3. Verificar con `vercel schedules list` y `vercel schedules executions list dmc-uv-refresh`: ejecuciones `updated` y `throttled` alternadas, sin errores.
4. Desactivar si hace falta con `vercel schedules disable dmc-uv-refresh`, o retirando `SMARTNFC_DMC_UV_AUTO` y redesplegando.
