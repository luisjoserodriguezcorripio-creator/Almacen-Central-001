# Escáner DCode DC7122bt en Liquidación

La página `liquidacion.html` acepta lecturas HID (teclado): caracteres rápidos + Enter/Tab/CR/LF. El campo **Factura** recibe el código y lo baja al chip verde.

## Cómo probar sin el lector

1. Entra como **Despachador**.
2. En **ID de carga** escribe `002712426` y pulsa **Enter** (queda `IDC-002712426` en verde).
3. El cursor pasa solo a **Factura**.
4. Escribe `FT-003978989` o `FT'003978989` y pulsa **Enter**.
5. Debe aparecer el chip verde de la factura.

También vale pegar varias facturas separadas por salto de línea.

## Configuración recomendada del DC7122bt

Usa el **dongle USB** (modo teclado HID). Si el lector está en **Bluetooth SPP**, el PC no escribe en el campo: cambia a **HID** con el manual del equipo.

En el manual de programación (familia DCode / End Mark), escanea en este orden:

1. **Factory Mode** (solo si el lector quedó mal configurado).
2. **End Mark → CR** (terminador Enter). Evita **None**. **LF+CR** también funciona con la web.
3. Idioma de teclado alineado con Windows (**UNITED STATES** o el de tu PC). Si el guion sale como apóstrofe (`FT'…`), la web lo corrige a `FT-`.
4. Deja **CODE128** (y Code 39 si aplica) en **ON**.

No uses modo **SPP** para esta página: hace falta un puerto serie y software extra. HID + dongle es el camino correcto.

## Si “no escribe nada”

- Comprueba que el cursor esté en **Factura** (tras registrar el IDC ya debería enfocarse solo).
- Prueba teclear un código + Enter.
- Si el teclado físico escribe y el lector no, revisa dongle/HID y End Mark CR en el manual.
