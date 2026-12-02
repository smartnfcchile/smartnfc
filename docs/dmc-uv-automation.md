# Automatización centralizada DMC UV (desactivada)

Estado: preparada, **no activa**. NO GO para producción. No activar consultas periódicas reales hasta confirmar con la DMC las condiciones de uso (frecuencia admitida, límites y términos del servicio).

## Diseño

- Ruta: `GET /api/cron/dmc-uv`, mismo patrón que `/api/cron/local-reports` (`Authorization: Bearer <CRON_SECRET>`, comparación en tiempo constante, respuestas sin detalles del proveedor).
- Reutiliza `ingestDmcUv()` y la caché nacional `DmcUvSnapshot` (fila única). Sin cambios de esquema ni migraciones.
- Una consulta nacional por intervalo, sin importar empresas, campañas ni trabajadores: el bloqueo `pg_try_advisory_xact_lock` y `attemptedAt` deciden quién consulta; las demás llamadas responden `throttled`. Las landings públicas solo leen la caché.
- Intervalo: `SMARTNFC_DMC_UV_INTERVAL_MINUTES` (por defecto 15; mínimo 15; máximo 1440). Valores inválidos vuelven a 15. Se respeta estrictamente entre consultas manuales y automáticas. Si el planificador se adelanta unos segundos, esa ejecución responde `throttled` y la siguiente consulta; el intervalo efectivo puede llegar al doble del configurado.
- Ante fallos (red, HTTP distinto de 200, JSON inválido, credenciales ausentes) se conservan las últimas mediciones; el intento queda registrado y no se reintenta antes del siguiente intervalo.
- Mediciones vencidas: la landing marca como "NO ACTUALIZADO" toda lectura con más de 30 minutos (`dmcQuality`). Con intervalos mayores a ~25 minutos esto ocurrirá con frecuencia, por diseño.
- Credenciales solo en el servidor: `SMARTNFC_DMC_USER` y `SMARTNFC_DMC_TOKEN` (nunca `NEXT_PUBLIC_*`). La consulta manual `scripts/dmc-uv-local.ps1 -ConsultaManual` sigue disponible y comparte el mismo control.

## Variables

| Variable | Valor para activar | Por defecto |
|---|---|---|
| `SMARTNFC_DMC_UV` | `1` | desactivado |
| `SMARTNFC_DMC_UV_AUTO` | `1` | desactivado (la ruta responde 404) |
| `SMARTNFC_DMC_UV_INTERVAL_MINUTES` | `15` | 15 |
| `CRON_SECRET` | ya existente | — |
| `SMARTNFC_DMC_USER`, `SMARTNFC_DMC_TOKEN` | credenciales DMC | — |

## Estimación de consumo (intervalo de 15 minutos)

- Consultas DMC: 96 al día, unas 2.900 al mes, constantes.
- Funciones Vercel: 96 invocaciones al día de pocos segundos, casi todo espera de red; el CPU activo es mínimo.
- Planificador: Vercel Hobby no admite esta frecuencia (ya rechazó el cron horario de reportes Local). Requiere plan Pro o un planificador externo autorizado. GitHub Actions privado factura un mínimo de 1 minuto por ejecución, unos 2.900 minutos al mes, por encima de los 2.000 incluidos en el plan gratuito.
- PostgreSQL (Neon): dos transacciones breves por intervalo sobre una sola fila de pocos KB; almacenamiento despreciable. El costo relevante son los despertares del cómputo: si la base estaría inactiva, una llamada cada 15 minutos con suspensión a los 5 minutos la mantiene activa alrededor de un tercio del día (unas 8 h diarias, ~240 h al mes en el tamaño mínimo). Si ya hay tráfico continuo, el costo adicional es casi nulo. Un intervalo de 30 minutos lo reduce a la mitad.
- Tráfico saliente: una respuesta nacional por intervalo, limitada a 8 MB; tamaño real no medido.

## Activación (requiere aprobación)

1. Confirmar condiciones de la DMC.
2. Aplicar en producción la migración `20261201190000_dmc_uv_snapshot` con el procedimiento aprobado.
3. Configurar las variables del servidor en el entorno de despliegue.
4. Programar `GET /api/cron/dmc-uv` cada 15 minutos con `docs/vercel-dmc-uv.example.json` (Vercel Cron, o su equivalente en Vercel Schedules) o con un planificador autorizado. No está incluido en `vercel.json`.
5. Verificar una ejecución `updated` y la siguiente `throttled`.
