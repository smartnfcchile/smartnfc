# SmartNFC Pet · Procedimiento de migración, despliegue y reversión

Estado: **preparado, no ejecutado**. NO GO para producción y Preview. Ningún paso de este documento se ha ejecutado fuera del laboratorio local.

## Principios

- Las migraciones Pet son **exclusivamente aditivas**: `20261129200000_pet_v1`, `20261130120000_pet_batch_kind` y `20261130120100_pet_claim_cooldown`.
  - No contienen DROP, RENAME, ALTER COLUMN TYPE ni SET NOT NULL sobre datos existentes.
  - El único cambio en una tabla existente es la columna `Company.accountKind`, que es nullable.
  - Los triggers nuevos sobre `Company` solo se disparan con `UPDATE OF "accountKind"`.
- **Orden obligatorio: primero la migración y después el código.** El cliente Prisma generado lee todas las columnas de `Company`. Por eso el código nuevo falla contra una base sin `Company.accountKind`, aunque `PET_ENABLED` esté apagado (verificado en el laboratorio).
- **El código anterior funciona sobre la base migrada.** Esto lo verificó el cliente Prisma de `main` (a72711e), que creó, leyó, editó y borró empresas, usuarios y licencias sobre la base con las migraciones Pet aplicadas. Gracias a eso la reversión de código no requiere revertir la base.
- `PET_ENABLED` queda apagado por defecto. Con el interruptor apagado:
  - el resolver de entitlements no consulta tablas Pet;
  - páginas, API y acciones de Pet responden 404 o «no disponible»;
  - los demás productos no cambian. Se verificó con la suite de entitlements existente: 34/34 sobre una base anterior a Pet que luego se actualizó con las migraciones.

## Despliegue futuro (requiere aprobación explícita en cada paso)

1. **Respaldo:** crear un punto de restauración o rama de Neon de la base de destino antes de migrar.
2. **Verificación de la base (Preview independiente):**
   - Configurar `PET_DB_EXPECTED_HOST`, `PET_DB_EXPECTED_NAME` y `PET_DB_MARKER`.
   - Ejecutar en la base de destino: `ALTER DATABASE <base> SET smartnfc.pet_env = '<marcador>'`.
   - Correr `npx tsx scripts/pet/assert-pet-db.ts`, que debe terminar con código 0.
3. **Migración:** `npx prisma migrate deploy` sobre la base verificada. Son operaciones de metadatos o de tablas nuevas; en PostgreSQL 11+ no reescriben tablas existentes.
4. **Despliegue del código** con `PET_ENABLED` sin definir. Validar que Empresas, Local, UV y Superadmin operan igual.
5. **Habilitación:**
   - Definir `PET_ENABLED=1` solo en el entorno aprobado.
   - En Preview, Pet además exige la verificación de identidad de la base (`lib/pet/db-guard.ts`), y sin ella queda deshabilitado (falla cerrada).
6. **Inventario comercial:** los lotes `COMMERCIAL` (`PET-COM-…`) solo se generan con `VERCEL_ENV=production`. Las chapitas LAB (`PET-LAB-…`) y las chapitas sin lote nunca se activan en producción.

## Reversión

| Situación | Acción | Datos |
|---|---|---|
| Falla funcional de Pet | Quitar `PET_ENABLED` (o dejarlo en un valor distinto de `1`) y volver a desplegar | Se conservan |
| Falla del código nuevo | Volver a desplegar la versión anterior. Es compatible con la base migrada | Se conservan |
| Revertir el esquema | **No se recomienda.** Requiere una migración nueva y revisada. No se modifican migraciones históricas | Riesgo de pérdida: evaluar primero el respaldo |

## Preview con base independiente (pendiente)

- No se crearon proyectos Neon ni se modificó Vercel.
- `vercel.json` no excluye `feat/pet-v1-lab`: **un push dispararía un Preview con las variables actuales de Preview**. Antes de cualquier push hay que excluir la rama o configurar el entorno independiente y verificarlo con el paso 2.
