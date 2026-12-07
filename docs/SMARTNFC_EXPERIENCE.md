# SmartNFC Experience

Landing `/experiencia` (noindex) con cuatro experiencias demostrativas. Rama `feat/smartnfc-experience`.

## Estado

- **E1 — Diseño visual:** aprobado (commit `9efba98`).
- **E2 — Experiencias funcionales:** aprobado visualmente. Rutas estáticas sin base de datos, salvo el perfil real:
  - `/experiencia/perfil`: perfil real de Ariel Jara (misma página `/c/[slug]`, sin modificarla) con botón de retorno.
  - `/experiencia/sakura` y `/experiencia/sakura/carta`: `LocalLandingView` con datos ficticios; acciones simuladas.
  - `/experiencia/uv`: `CampaignLandingContent` con identidad SmartNFC; bloque UV 3.0 solo si existe la instantánea oficial DMC; si no, enlace al pronóstico oficial. Nunca datos inventados.
  - `/experiencia/hipolito`: `PublicPetClient` en modo `demo` (sin lecturas, sin geolocalización, contacto simulado con avisos comerciales) y conmutador de modo extravío.
- Compartir usa siempre `https://www.smartnfc.cl/experiencia`.
- `?k=` (identificador del llavero) se conserva entre la landing y las experiencias (`lib/experience/navigation.ts`).
- Las demos no registran métricas en los motores Local, Pet ni UV.

## Pendientes para E5 (antes de la publicación comercial; no bloquean E3)

1. **Confirmar la migración UV 3.0** (`20261201190000_dmc_uv_snapshot`): el workflow `neon-production-uv30.yml` se ejecutó con éxito dos veces el 2026-12-04 (runs `47389594472` y `47390971885`), pero no se pudo confirmar sin autenticación que una de ellas haya sido `migrate`.
2. **Confirmar existencia y actualización de `DmcUvSnapshot`** en producción (consulta de solo lectura autorizada).
3. **Confirmar la programación automática de la ingesta UV** (`GET /api/cron/dmc-uv`). Al 2026-12-07 la ruta responde 401 sin credenciales en producción, lo que indica `SMARTNFC_DMC_UV=1` y `SMARTNFC_DMC_UV_AUTO=1`; no hay planificador en el repositorio. `docs/dmc-uv-automation.md` ("no activa") está desactualizado respecto de ese estado.
4. **Validar integralmente `/experiencia/perfil`** con acceso a datos reales en un entorno autorizado. La revisión visual del botón de retorno fue solo una superposición simulada sobre `/c/ariel-jara` en producción, no una prueba de la ruta nueva.

## Pruebas

`npx tsx --test scripts/tests/experience.test.ts` (sin base de datos).
