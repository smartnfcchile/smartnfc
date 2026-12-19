GENERADOR DE TARJETAS DE ACTIVACIÓN SMARTNFC — INSTRUCCIONES

Qué hace
  Crea, en este computador y sin internet, las tarjetas de activación de un lote comercial:
  · un PDF CONFIDENCIAL para imprimir las tarjetas (código privado + QR de control de embalaje);
  · un manifiesto PÚBLICO de tarjetas para cargar en SmartNFC (no contiene códigos);
  · una evidencia de generación para archivar (no contiene códigos ni la clave).
  No necesita instalar nada, ni terminal, ni Claude. No envía ni guarda nada por su cuenta.

Antes de empezar
  1. El lote debe estar creado en SmartNFC y su archivo privado verificado (Producción → Nuevo lote → Lotes creados
     recientemente). Sin esa verificación SmartNFC no entrega el manifiesto de fabricación.
  2. Descarga el manifiesto de fabricación: SmartNFC → Producción → Lotes → ficha del lote →
     «Regenerar manifiesto desde la base» → comprueba que dice «La huella regenerada coincide con la aprobada» →
     «Descargar manifiesto».
  3. En la misma ficha del lote copia la «Huella del archivo privado» (64 caracteres). La herramienta la usa para
     rechazar un archivo privado modificado (por ejemplo, un código cambiado sin querer).
  4. Ten a mano el archivo privado del lote (PET-COM-…-codigos-PRIVADOS.csv), UNO de los dos respaldos cifrados de la
     clave de tarjetas (pendrive) y la contraseña anotada de ese respaldo. La clave de producción solo existe cifrada
     (ver «Manual de la ceremonia de la clave»); la herramienta rechaza una clave de producción en claro.
  5. Recomendado: desconecta internet (modo avión o desenchufa el cable). La herramienta no lo usa de todas formas.

Generar las tarjetas de un lote (primera vez)
  1. Abre el archivo «Generador-Tarjetas-SmartNFC.html» con doble clic (se abre en Edge o Chrome).
  2. Paso 1: deja marcada «Tarjetas del lote completo» y marca la confirmación de que es la primera vez.
  3. Paso 2: selecciona los tres archivos, pega la huella del archivo privado, escribe la contraseña del respaldo de
     la clave y pulsa «Comprobar archivos».
     Todas las líneas deben salir en verde (✔). Revisa que el lote, la cantidad, la numeración y la huella de la
     clave sean los esperados. Si cambias cualquier archivo u opción, vuelve a pulsar «Comprobar archivos».
  4. Paso 3: pulsa «Generar tarjetas» y descarga los tres archivos.
  5. Pulsa «Terminar y borrar de la memoria» y cierra la ventana.

Dónde va cada archivo
  · PDF «TARJETAS-IMPRENTA-CONFIDENCIAL-…»: PRIVADO. Solo para ti y la imprenta de tarjetas. Nunca al fabricante de
    chapitas, nunca por correo sin cifrar, nunca a SmartNFC. Imprime al 100 % (sin ajustar a la página).
  · «TARJETAS-MANIFIESTO-PUBLICO-…json»: PÚBLICO. Cárgalo en SmartNFC → Producción → Estación → Conciliación del lote →
    «Importar manifiesto de tarjetas», pegando la huella que muestra la herramienta.
  · «EVIDENCIA-GENERACION-TARJETAS-…json»: PÚBLICO. Archívalo con los registros del lote.
  El fabricante de chapitas solo recibe los archivos públicos de fabricación (QR y manifiesto de fabricación), nunca
  tarjetas, archivo privado ni clave.

Reponer una tarjeta
  · Dañada: destrúyela. En el paso 1 elige «Reposición», escribe el N.º de chapita y el N.º de la tarjeta nueva
    (el número de la tarjeta anterior + 1; la primera tarjeta es la 1), marca «Tarjeta dañada» y confirma la destrucción.
  · Extraviada: primero repórtala como extraviada en SmartNFC (la chapita queda en cuarentena). Solo cuando SmartNFC
    muestre la cuarentena LIBERADA (tarjeta recuperada y destruida) genera la reposición marcando «Tarjeta extraviada».
    Si la tarjeta no aparece o pudo ser fotografiada, la cuarentena se mantiene: no repongas.
  · Importa en SmartNFC el manifiesto de reposición (pide motivo y constancia de destrucción). Si el número de tarjeta no
    es el correcto, SmartNFC lo rechaza e indica el número que corresponde: destruye ese PDF y genera de nuevo.

Si algo sale en rojo (✖)
  · «no corresponden»: el archivo privado y el manifiesto son de lotes distintos o están incompletos. Usa los del mismo lote.
  · «alterado» o «no es el original registrado en SmartNFC»: el archivo fue modificado (por ejemplo, abierto y guardado
    en una planilla) o la huella copiada no es la de este lote. Usa el archivo original y copia de nuevo la huella.
  · «Clave de tarjetas …»: el respaldo o la clave no son válidos, fueron modificados o la contraseña no corresponde a
    ese respaldo (revisa lo anotado: 6 grupos de 4 caracteres).
  · SmartNFC rechaza el manifiesto con «no está autorizada» o «REVOCADA»: se usó una clave que no es la autorizada en
    SmartNFC → Producción → Claves de tarjetas. Destruye el PDF generado y usa la clave autorizada.
  No intentes corregir archivos a mano. Avisa al administrador.

Cuidados
  · No generes dos veces las tarjetas del mismo lote: imprimirías tarjetas repetidas. Si una impresión salió mal,
    destruye las hojas defectuosas y reimprime el MISMO PDF, o usa «Reposición» para tarjetas sueltas.
  · Las tarjetas con clave de LABORATORIO dicen «FICTICIO — NO VÁLIDO» y SmartNFC productivo las rechaza.
  · Las confirmaciones de esta herramienta (primera vez, destrucción, cuarentena liberada) no reemplazan la
    autorización en SmartNFC: SmartNFC decide al importar y rechaza lo que no corresponde.
  · Guarda el PDF confidencial solo el tiempo necesario y elimínalo de forma segura después de imprimir.
