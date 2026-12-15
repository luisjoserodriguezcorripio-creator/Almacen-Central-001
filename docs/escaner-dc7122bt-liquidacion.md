# Escáner DCode DC7122bt en Liquidación

La página `liquidacion.html` acepta lecturas HID (teclado): caracteres rápidos + Enter/Tab/CR/LF. El campo **Factura** recibe el código y lo baja al chip verde.

Si el lector **ni pita** al apuntar, el problema es del hardware/config, no de la web. Sigue primero la sección **Si el escáner ni pita**.

## Si el escáner ni pita

Orden estricto. No abras aún Liquidación.

### 1) Encendido y batería

1. Busca el botón de encendido del DC7122bt y enciéndelo.
2. Mira el LED: si no enciende nada, cárgalo con el cable USB del kit **al menos 20–30 minutos** y vuelve a intentar.
3. Al pulsar el gatillo debe verse luz/aimer (punto o haz). Si no hay luz ni beep → batería o equipo apagado/dañado.

### 2) Volumen del buzzer (manual)

En el manual de programación (familia DCode, sección **Buzzer Setup**):

1. Escanea el código **Volume-ON** (por defecto suele estar ON).
2. No dejes **Volume-OFF**: el lector puede leer sin sonar y parece “roto”.

### 3) Dongle USB (modo recomendado)

1. Enchufa el **dongle USB** directo al PC (no hub ni extensión).
2. Espera a que Windows lo reconozca (como teclado HID).
3. Acerca el lector al dongle (unos metros) y pulsa el gatillo sobre un código de barras claro (factura o cualquier Code 128 / QR de prueba).
4. Debe **pitar** al decodificar. El LED suele quedar fijo cuando está enlazado al dongle.

Si no pita con el dongle:

1. Desenchufa el dongle.
2. En el manual, escanea **Factory Mode** (restaura fábrica; úsalo solo si hace falta).
3. Vuelve a emparejar según el manual del DC7122bt (modo **2.4G / dongle** + código de **Pair** si tu manual lo trae).
4. Enchufa otra vez el dongle y prueba.

### 4) No uses SPP para esta página

- **HID / dongle / Bluetooth HID** = escribe como teclado → correcto.
- **Bluetooth SPP** = puerto serie; la web de Liquidación **no** lo usa. Si quedó en SPP, pásalo a HID con el manual.

### 5) Ángulo, distancia y simbología

1. No apuntes a 90° pegado al papel: inclina un poco y aléjate 10–30 cm.
2. Prueba otro código (etiqueta clara). Si el de la factura está borroso, el lector no pitará.
3. En el manual deja **CODE128-ON** (y Code 39 / QR si escaneas 2D). Si la simbología está OFF, no decodifica y no pita.

### 6) Prueba en Bloc de notas (antes que la web)

1. Abre **Bloc de notas** (Notepad) en el PC.
2. Haz clic dentro de la ventana vacía.
3. Escanea un código. Debe:
   - **Pitar**, y
   - Escribir el texto + Enter (o saltar de línea).
4. Si pita y escribe en Notepad → el lector está bien. Entonces sí prueba Liquidación.
5. Si **ni pita** en Notepad → sigue siendo hardware/config; no culpes a Pages ni a `liquidacion.html`.

## Cuando ya pita y escribe en Notepad

1. Entra a Liquidación como **Despachador**.
2. IDC + Enter → el cursor va a **Factura**.
3. Escanea la factura (o teclea `FT-003978989` / `FT'003978989` + Enter).
4. Debe bajar el chip verde.

Si pita en Notepad pero la web no registra, revalidamos Pages (`liquidacion.html?v=89` tras el merge del fix).

## Configuración recomendada (cuando ya pita)

En el manual (End Mark / Language / simbologías), en este orden:

1. **Factory Mode** solo si quedó mal configurado.
2. **End Mark → CR** (terminador Enter). Evita **None**. **LF+CR** también sirve en la web.
3. Idioma de teclado alineado con Windows (**UNITED STATES** o el de tu PC). Si el guion sale como apóstrofe (`FT'…`), la web lo corrige a `FT-`.
4. **CODE128-ON** (y las demás que uses) en ON.
5. **Volume-ON**.

## Cómo probar la web sin el lector

1. Despachador → en **ID de carga** escribe `002712426` + **Enter**.
2. El cursor pasa a **Factura**.
3. Escribe `FT-003978989` o `FT'003978989` + **Enter**.
4. Debe aparecer el chip verde.
