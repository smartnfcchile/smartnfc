# SmartNFC Core — E1.5: catálogo de fabricación Pet y calibración del QR

Estado: **implementado y validado en local.** Sin push, merge, despliegue ni migración productiva.
**Los ocho SKU siguen en `REFERENCE`.** Solo el propietario los confirma, con muestras físicas y especificaciones definitivas.

## 1. Especificación de referencia

| SKU | Ø de referencia | Material de referencia | Chip |
|---|---|---|---|
| `PET-STD-PM`, `PET-STD-PH` | 30 mm | Impresión 3D | por definir |
| `PET-STD-GM`, `PET-STD-GH` | 25 mm | Impresión 3D | por definir |
| `PET-PRE-PM`, `PET-PRE-PH` | 30 mm | Acrílico | por definir |
| `PET-PRE-GM`, `PET-PRE-GH` | 27 mm | Acrílico | por definir |

El material es decisión del propietario (18-12-2026). Lo registra la migración `20261219100000_core_pet_reference_materials`:
solo datos, idempotente, y no toca fichas confirmadas ni materiales ya definidos.

**Pendiente de muestra física:** diámetro real y tolerancia, espesor, peso, perforación (diámetro, posición, interior u oreja
exterior), modelo de chip, tamaño y ubicación de la antena, proceso de impresión y tamaño final del QR.

## 2. Correcciones

1. **Aviso de tamaño del QR** (`pieceFitWarning`). Antes comparaba el ancho del QR con el diámetro, así que 20 mm (total 24,85 mm)
   no avisaba en ninguna chapita. Ahora, si ancho = alto, la pieza se trata como redonda y se compara la **diagonal** del total
   (QR + zona de silencio). Aparece en la pantalla de la orden y en la portada del PDF. Es un aviso, no un bloqueo.
2. **Confirmación de SKU** (`validateSkuFields`). `CONFIRMED` habilita la fabricación y ahora exige ancho, alto, materialidad y
   modelo de chip, tanto al crear como al editar. Se valida en la aplicación; la base no tiene una restricción equivalente.

El PDF de una orden antigua con QR que no caben se regenera con el aviso nuevo en la portada. El JSON, la huella de la orden, el CSV
y las planchas no cambian. El PDF de P2a sigue idéntico byte a byte.

## 3. Geometría del QR

El QR tiene 33 × 33 módulos. La zona de silencio agrega 4 por lado, así que el espacio total es de 41 módulos: `total = QR × 41 / 33`.

| Tamaño del QR | Módulo | Total con zona de silencio | Diagonal del total | Ø 25 | Ø 27 | Ø 30 |
|---|---|---|---|---|---|---|
| 10 mm | 0,303 mm | 12,42 mm | 17,57 mm | cabe con borde | cabe con borde | cabe con borde |
| 11 mm | 0,333 mm | 13,67 mm | 19,33 mm | cabe con borde | cabe con borde | cabe con borde |
| 12 mm | 0,364 mm | 14,91 mm | 21,08 mm | cabe con borde | cabe con borde | cabe con borde |
| 13 mm | 0,394 mm | 16,15 mm | 22,84 mm | invade el borde | cabe con borde | cabe con borde |
| 14 mm | 0,424 mm | 17,39 mm | 24,60 mm | invade el borde | invade el borde | cabe con borde |
| 15 mm | 0,455 mm | 18,64 mm | 26,36 mm | **no cabe** | invade el borde | cabe con borde |

«Borde» es un supuesto de 1,5 mm por lado, usado solo en la hoja de calibración. El aviso del sistema no lo descuenta.

> **Límite del cálculo.** El cálculo es solo geométrico, con el QR centrado. **Todavía no contempla las perforaciones ni las
> tolerancias definitivas de fabricación, porque requieren muestras físicas.** Tampoco descuenta los textos, el marco ni el
> número de fabricación. Que no aparezca un aviso **no** significa que el tamaño esté validado ni que el QR se lea sobre el
> material final.

El tamaño por defecto (20 mm) no cabe en ninguna chapita. No se cambió: el valor definitivo por SKU se fija después de la prueba física.

## 4. Hoja de calibración

```
npx tsx scripts/production/qr-calibration.mts <archivo.pdf FUERA del repositorio>
```

- **Página 1, lectura:** 5 muestras distintas por tamaño, de 10 a 15 mm. Indica por separado el tamaño del QR, la zona de silencio y el
  total, con casillas para anotar los resultados.
- **Página 2, encaje:** siluetas de 25, 27 y 30 mm a tamaño real. El recuadro gris marca el total con la zona de silencio.
- **Códigos ficticios** con la misma densidad que los reales. Usan el dominio reservado `pruebas.invalid`, que no abre ninguna página
  ni consulta producción.

## 5. Validación de muestras, con cualquier fabricante

Al menos 3 piezas por cada combinación de línea y diámetro:

1. Medir diámetro, espesor, peso, perforación y centrado del QR.
2. Leer el QR 10 de 10 veces en Android e iPhone, con luz interior, sol y reflejo.
3. Leer el NFC por ambas caras, con la argolla puesta y sobre el collar. Registrar modelo de chip, UID y capacidad.
4. Programar y releer en la estación, sin bloquear el chip.
5. Exponer a agua, roce y caída, y repetir los puntos 2 y 3.
6. Comprobar que QR, chip y número corresponden a la misma unidad.

Después, el propietario completa la ficha en el Catálogo y decide si la confirma.

## 6. Pruebas

- `production-order.test.ts`: encaje por diagonal, máximos por diámetro, piezas rectangulares y aviso en los ocho modelos y en el PDF.
- `production-qr-calibration.test.ts`: medidas del símbolo y del total en el PDF, decodificación independiente, textos y clasificación.
- `production-identity.test.ts`: confirmación de SKU campo por campo, los ocho SKU en `REFERENCE` y migración idempotente.

No hay todavía ninguna lectura física de esta hoja.
