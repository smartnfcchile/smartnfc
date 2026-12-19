MANUAL DE LA CEREMONIA DE LA CLAVE DE TARJETAS — SmartNFC

Qué es
  La clave de tarjetas firma el QR de control de cada tarjeta de activación. Quien la tenga podría fabricar tarjetas
  que SmartNFC acepta en la conciliación, así que se crea una sola vez, en una ceremonia, y se guarda solo en DOS
  respaldos cifrados. SmartNFC nunca la recibe: solo conoce su huella pública (keyId).
  La clave de PRODUCCIÓN no existe en ningún archivo en claro. Para generar tarjetas se abre uno de sus respaldos con
  su contraseña dentro del Generador de tarjetas, sin internet.

Quiénes
  · Responsable: crea la clave y custodia el respaldo 1 y su contraseña.
  · Testigo: observa cada paso y custodia el respaldo 2 y su contraseña.
  Nadie más mira la pantalla. No se graba ni se fotografía la pantalla.

Antes de la ceremonia (preparación)
  1. Ensaya completa la ceremonia con «Práctica (LABORATORIO)» y el Generador de tarjetas, de principio a fin.
  2. Un computador de confianza con Edge o Chrome actualizados. Copia a ese computador la herramienta
     «Ceremonia-Clave-Tarjetas-SmartNFC.html». El administrador comprueba que su huella SHA-256 sea la publicada en
     el informe de la versión, y que la versión y compilación que muestra la página sean las esperadas.
  3. Dos pendrives NUEVOS (o formateados), rotulados «RESPALDO 1» y «RESPALDO 2».
  4. Dos hojas de papel y lápiz pasta, rotuladas «CONTRASEÑA RESPALDO 1» y «CONTRASEÑA RESPALDO 2».
  5. Dos sobres de seguridad, uno para cada contraseña.
  6. Acordar dos lugares de custodia distintos (por ejemplo, la oficina y la casa del testigo; o una caja fuerte).
     El respaldo 1 y la contraseña 1 NUNCA en el mismo lugar; lo mismo para el 2.

Ceremonia (paso a paso)
  1. Desconecta internet: activa el modo avión o desenchufa el cable. La herramienta lo exige para PRODUCCIÓN.
  2. Abre «Ceremonia-Clave-Tarjetas-SmartNFC.html» con doble clic. Debe decir «Sin conexión a internet: correcto».
  3. Paso 1: elige «Clave REAL de PRODUCCIÓN», marca la confirmación, escribe el nombre (por ejemplo
     «Tarjetas SmartNFC 2027»), el responsable y el testigo. Pulsa «Generar clave y respaldos cifrados».
  4. Paso 2: anota la HUELLA de la clave (keyId, 16 caracteres) en ambas hojas.
     · Responsable: copia la contraseña 1 en su hoja, letra por letra, y la lee en voz baja al testigo, que la compara.
     · Testigo: igual con la contraseña 2.
     · Descarga el respaldo 1 y guárdalo en el pendrive «RESPALDO 1». Descarga el respaldo 2 y guárdalo en el pendrive
       «RESPALDO 2». Si el navegador los guardó en «Descargas», muévelos (no copies) a cada pendrive.
     · Marca la confirmación y pulsa «Ocultar contraseñas y verificar la recuperación». Las contraseñas desaparecen.
  5. Paso 3: con cada pendrive conectado, selecciona su respaldo y escribe su contraseña LEYÉNDOLA DEL PAPEL.
     Ambos deben quedar «✔ recuperado». Si uno falla: revisa lo anotado; si sigue fallando, NO continúes:
     pulsa «Terminar», destruye pendrives y hojas, y repite la ceremonia desde el principio.
  6. Paso 4: descarga el «REGISTRO-PUBLICO-CLAVE-TARJETAS-PRODUCCION-<keyId>.json». No contiene la clave ni las
     contraseñas. Pulsa «Terminar y borrar de la memoria» y cierra el navegador.
  7. Revisa la carpeta «Descargas» del computador: no debe quedar ningún RESPALDO-… (solo el registro público).
     Vacía la papelera.
  8. Guarda cada contraseña en su sobre cerrado y firmado sobre el cierre. Lleva cada pendrive y cada sobre a su
     lugar de custodia.

Registro en SmartNFC (con internet, otro momento)
  1. SmartNFC → Superadmin → Producción → «Claves de tarjetas de activación».
  2. «Autorizar una clave de producción»: sube SOLO el registro público. Revisa la huella, el nombre, el responsable,
     el testigo y las huellas de los dos respaldos. Escribe la huella (keyId) para confirmar y autoriza.
  3. Desde ese momento SmartNFC acepta manifiestos de tarjetas de esa clave y RECHAZA los de laboratorio.

Usar la clave para generar tarjetas
  En el Generador de tarjetas, en «Clave de tarjetas» selecciona el respaldo (pendrive) y escribe su contraseña.
  Usa el respaldo del custodio presente. Al terminar, pulsa «Terminar» y retira el pendrive.

Revisión periódica (cada 6 meses y antes de cada lote grande)
  En esta herramienta elige «Verificar un respaldo existente», selecciona el respaldo y escribe su contraseña.
  Debe abrir la misma huella autorizada en SmartNFC. Hazlo con los dos respaldos.

Si algo sale mal
  · Se perdió UN respaldo o UNA contraseña: la clave sigue disponible con el otro. Realiza cuanto antes una ceremonia
    nueva (clave nueva), autorízala, empieza a usarla y revoca la anterior en SmartNFC cuando ya no se necesite.
  · Se perdieron LOS DOS: la clave se perdió. Ceremonia nueva y revocación de la anterior. Las tarjetas ya impresas
    e importadas siguen sirviendo para conciliar; las reposiciones de esos lotes se generan con la clave nueva.
  · Sospecha de que alguien vio una contraseña Y tuvo acceso a su respaldo: trata la clave como comprometida.
    Revócala de inmediato en SmartNFC y realiza una ceremonia nueva.
  · Nunca envíes un respaldo, una contraseña o una foto de ellos por correo, chat o nube. SmartNFC nunca los pide.
