# TimeSortify

TimeSortify lee las playlists propias de Spotify, reúne sus canciones sin repetir IDs y las envía a **Canciones que te gustan** según la fecha de incorporación elegida. El modo estricto envía una canción a la vez. Spotify puede decidir el orden en que esas canciones aparecen en la biblioteca.

## Desarrollo local

Usa Node.js 22.18 o posterior. Instala las dependencias y abre [TimeSortify en loopback](http://127.0.0.1:5173/).

```sh
npm ci
npm run dev
```

El Client ID de Spotify que usa la aplicación es público. La aplicación registrada en Spotify debe permitir `http://127.0.0.1:5173/callback` para la URL local. Spotify permite variar el puerto de las URI de loopback con PKCE. Para un despliegue HTTPS, registra el origen exacto con el sufijo `/callback`. Usa `127.0.0.1` para desarrollo local, ya que Spotify exige la dirección IP de loopback. Los permisos y requisitos de cuenta dependen del modo de acceso de la aplicación registrada. [Reglas de redirección y acceso de Spotify](https://developer.spotify.com/personal/documentation/web-api/concepts/redirect_uri).

La sesión se conserva en la pestaña actual y se renueva mientras el permiso sigue vigente. Es necesario volver a conectar tras cerrar la pestaña o después de que Spotify revoque la sesión. Si un envío queda incompleto, **Reintentar pendientes** envía solo las canciones que Spotify todavía no confirmó en ese intento.

## Validación

```sh
npm test
npm run lint
npm run check
npm run build
npm audit
```

Las pruebas automatizadas usan el ejecutor de Node.js y respuestas simuladas de Spotify. El informe técnico está en [docs/AUDIT_REPORT.md](../docs/AUDIT_REPORT.md).

Para ejecutar las pruebas de navegador, instala Chromium de Playwright y ejecuta la suite E2E.

```sh
npx playwright install chromium
npm run test:e2e
```

La suite compila la aplicación, inicia una vista previa en loopback y simula todas las solicitudes a Spotify. Puedes usar un navegador Chromium ya instalado indicando su ejecutable en `QA_CHROMIUM_PATH`.
