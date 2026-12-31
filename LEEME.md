# Inventario por voz (prototipo)

App web instalable (PWA) para llevar el inventario de un negocio hablando.

## Probar en la computadora
```bash
cd inventario-voz
python3 -m http.server 8000
```
Abre http://localhost:8000 en **Chrome**, entra a Ajustes y pega tu clave de la API de Claude.

## Probar en el celular
El micrófono solo funciona con **HTTPS**, así que hay que publicar la carpeta en un hosting estático
gratuito (GitHub Pages, Netlify, Cloudflare Pages). Luego, en el celular: abrir el enlace →
menú del navegador → "Agregar a pantalla de inicio".

## Archivos
- `index.html`, `styles.css`: interfaz.
- `app.js`: pantallas, dictado por voz y edición manual.
- `store.js`: datos, lotes por caducidad (se descuenta primero lo que vence antes), historial y deshacer.
- `tendencias.js`: pestaña Tendencias (compras, ventas, mermas, alertas de agotamiento, productos sin movimiento y gráfica).
- `ia.js`: envía la frase y el inventario a Claude y recibe las acciones en JSON.
- `sw.js`, `manifest.webmanifest`, `icon.svg`: instalación y uso sin conexión.

## Limitaciones del prototipo
- La clave de la API se guarda en el navegador del teléfono. Para dar la app a otras personas
  hace falta un pequeño servidor intermedio que guarde la clave y cobre/limite el uso.
- Los datos viven solo en ese teléfono; usa "Descargar respaldo" en Ajustes.
