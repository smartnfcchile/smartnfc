# SmartNFC Core — P2a: manifiesto de fabricación y plancha PDF de QR vectoriales

Estado: **implementado en `feat/core-p2a-production-pdf`, no fusionado ni desplegado.** Alcance autorizado: P0.1 + P2a.
Sin migraciones, sin cambios de datos, sin dependencias nuevas.

> **Actualización E1.8:** la pantalla ya **no genera planchas**. Conserva la validación del CSV y la creación del manifiesto, necesarias para
> registrar lotes históricos. Las planchas salen solo de una orden emitida (`CORE_E1_8_SUPPLIER_PACKAGE.md`). Lo que sigue describe P2a original;
> la geometría del PDF no cambia.

## 1. Qué hace

Ruta Superadmin: `/superadmin/produccion/fabricacion` (enlazada desde **Producción**).

1. Carga el **CSV público** de un lote Pet comercial (el que descarga «CSV público» en `/superadmin/mascotas`).
2. Lo valida: encabezado exacto, referencia `PET-COM-AAAAMMDD-XXXXXX`, mismo lote e identificación en todas las filas, tipo
   `COMMERCIAL`, estados conocidos, código público de 27 caracteres del alfabeto Pet, URL QR/NFC **idénticas** a
   `https://www.smartnfc.cl/pet/<código>?s=qr|nfc`, sin duplicados, NDEF dentro de NTAG213 y, opcionalmente, cantidad esperada.
   Un lote `PET-LAB` o cualquier otro dominio se rechaza.
3. **Rechaza** cualquier archivo que parezca de códigos privados (`codigo_privado`, «CONFIDENCIAL», «códigos privados de activación»)
   sin procesarlo ni conservarlo.
4. Crea o reutiliza el **manifiesto de fabricación** (sección 2).
5. Genera un PDF único con todos los QR vectoriales, numerados, por página A4, A3 o personalizada, y por rangos.

Todo ocurre **en el navegador**: el servidor solo entrega la página (protegida por `requireSuperAdmin`). No hay subida de archivos,
almacenamiento, consultas a la base ni registros con contenido. Se evita además el límite de 4,5 MB de respuesta de Vercel.

## 2. Manifiesto

Archivo `<REF>-manifiesto.json`, determinista (orden fijo de claves, LF, **sin fecha**):

```json
{
  "format": "smartnfc.production-manifest",
  "version": 1,
  "product": "PET_TAG",
  "batch": {"ref":"PET-COM-…","label":"…","kind":"COMMERCIAL"},
  "origin": "https://www.smartnfc.cl",
  "numbering": "publicCode-ordinal-asc",
  "unitCount": 100,
  "units": [
    {"serial":1,"label":"PET-COM-…-0001","publicCode":"…","qrUrl":"…?s=qr","nfcUrl":"…?s=nfc"}
  ],
  "sha256": "<64 hex>"
}
```

- **Numeración inicial**: una sola vez, por orden ordinal del código público (igual al orden de filas del CSV público). Las filas
  desordenadas producen la misma numeración.
- **Huella**: SHA-256 de un texto canónico (encabezado + una línea por unidad: número, etiqueta, código, URL QR, URL NFC).
  Cualquier cambio en la correspondencia o en el lote invalida la huella.
- **Aprobación**: la huella que el propietario registre al aprobar la fabricación es la referencia. Al reutilizar, se puede
  indicar la huella aprobada y debe coincidir. La huella interna detecta alteraciones accidentales; la huella aprobada registrada
  fuera del archivo detecta también alteraciones deliberadas.
- **Reutilización**: con el manifiesto cargado, la numeración sale **siempre** del manifiesto, nunca se recalcula. Si además se
  carga el CSV, se contrasta (mismos códigos y URL, ni uno más ni uno menos).
- **P1** deberá importar esta correspondencia exacta tras verificar la huella, no recalcularla.
- El manifiesto **no** contiene códigos privados, estados ni datos personales.

## 3. PDF

- Cada QR es **un trazado compuesto de rectángulos** (`re` + `f`) en **100 % K** (CMYK 0/0/0/1) sobre su zona de silencio en
  blanco (0 % de tinta). Sin imágenes PNG/JPG. Un objeto por QR al abrirlo en Illustrator o CorelDRAW.
- Corrección de errores **M** (la misma de todas las rutas QR existentes). URL Pet → versión 4 (33 × 33 módulos).
- Medidas físicas en mm a escala 1:1. El tamaño configurado es el del **símbolo**. La zona de silencio (mínimo 4 módulos, norma
  ISO/IEC 18004) se agrega alrededor y nada la invade: ni QR vecinos ni texto.
- Número de fabricación bajo cada QR (`0001`…), fuera de la zona de silencio. Encabezado por página: lote, identificación, rango,
  página, medidas, huella abreviada. Pie: **barra de control de 50 mm** para verificar la impresión al 100 %.
- Salida determinista: mismo manifiesto y parámetros → mismo PDF byte a byte (también entre Node y el navegador).
- Fuente: Helvetica estándar (no incrustada; Illustrator y CorelDRAW la sustituyen). Validar con Reny (sección 6).

## 4. Pruebas

`npm run test:production` (21 pruebas, datos ficticios, sin base de datos):

- `scripts/tests/production-manifest.test.ts`: reglas idénticas a `lib/pet`, CSV real del exportador Pet (cliente simulado en
  memoria), filas desordenadas, reproducibilidad, reutilización, duplicados, URL inválidas y dominios no autorizados, CSV mal
  formado, archivo privado, estados, manifiesto alterado (códigos, URL, numeración duplicada, orden, etiqueta, huella aprobada),
  contraste manifiesto ↔ CSV y ausencia de datos privados.
- `scripts/tests/production-qr-sheet.test.ts`: lectura del PDF generado, **reconstrucción de cada QR módulo a módulo** y
  comparación con la matriz de la URL del manifiesto, tamaño físico, zona de silencio libre, número visible, ausencia de imágenes
  y de texto privado, A4, A3, personalizada, páginas densas, rangos, determinismo, validación de parámetros, y mediciones de
  100, 500 y 1.000 unidades.

Verificación independiente adicional (herramientas externas fuera del repositorio): render con pdf.js y decodificación con jsQR.

## 5. Requisito futuro: SKU (P1 y P4, no implementado en P2a)

Se separan tres conceptos:

| Concepto | Ejemplo | Cambia |
|---|---|---|
| **SKU comercial** (catálogo y variante) | `PET-STD-PM`: estándar, perro macho, 30 mm | Precio, material, dimensiones, proveedor |
| **Lote de fabricación** | `PET-COM-AAAAMMDD-XXXXXX` | Fecha, proveedor, cantidad |
| **Identidad individual** | unidad 0042 = código público X | **Nunca** |

Modelos Pet iniciales: `PET-STD-PM/PH` (30 mm), `PET-STD-GM/GH` (25 mm), `PET-PRE-PM/PH` (30 mm), `PET-PRE-GM/GH` (27 mm).

- Un lote puede contener varios SKU. La asociación SKU ↔ unidad es un **dato adicional** de la unidad (P1): no altera el código
  público, los códigos de activación, el número de fabricación ni la huella del manifiesto (que solo cubre identidad).
- P1 propondrá `ProductSku` / variantes (dimensiones, material, proveedor, costo) reutilizables por UV, Personas, Locales y
  Soluciones, y una asignación unidad → SKU con historial si se reclasifica antes de la venta.
- P4 llevará inventario y distribución **por SKU y por unidad**.
- Exportaciones futuras: agrupar y ordenar por SKU **sin renumerar** (el número permanente se imprime igual). Un manifiesto v2
  podrá añadir el SKU por unidad fuera del texto canónico de identidad, o en una sección propia con su huella.
- Impacto físico: los QR de 25–27 mm de diámetro de chapita para gatos limitan el tamaño del QR (véase sección 6).

## 6. Limitaciones y pruebas físicas pendientes con Reny

- Tamaño mínimo real del QR por SKU (25, 27 y 30 mm de chapita): imprimir la plancha de prueba con 12, 14, 16 y 18 mm y leerla con
  varios Android e iPhone sobre el material final. Con 12 mm el módulo es de 0,36 mm; en un render de 150 dpi, jsQR no leyó 2 de 100.
- Proceso de impresión (UV, láser, serigrafía, tampografía) y ganancia de punto: puede requerir compensación o un mínimo mayor.
- Apertura en Illustrator y CorelDRAW de Reny: fuente sustituida, trazados compuestos, color 100 K, escala 1:1 (barra de 50 mm).
- Si Reny necesita datos variables en su propio software, el manifiesto o el CSV sirven de fuente; no se generan artes completas.
- Lotes reales anteriores a Core: aún **no** se procesó su CSV real (requiere autorización del propietario).
