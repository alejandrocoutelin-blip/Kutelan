# Kutelan

Sitio de joyería y su administrador. Cloudflare publica cada cambio de este repositorio.
(Jewelry shop and its admin page. Cloudflare publishes every change to this repository.)

- **Agregar, editar o vender piezas / manage listings:** https://kutelan.com/admin
- **Clave del administrador / admin password:** Cloudflare > Workers & Pages > kutelan > Settings > Variables and Secrets > `ADMIN_PASSWORD` (tipo Secret, 12+ caracteres). Cambiarla cierra todas las sesiones. / Changing it signs everyone out. Never put it in this repository.
- WhatsApp y envío gratis / WhatsApp number and free shipping amount: `public/pieza.js`
- Textos del sitio / site text: `public/index.html`
- Servidor / server: `src/worker.js`. Las piezas y fotos se guardan en Cloudflare, no aquí. / Listings and photos are stored in Cloudflare, not here.
