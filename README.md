# 🎧 spotiSong

**spotiSong** es una aplicación web de música en streaming, gratuita, creada para descubrir, escuchar y compartir tus canciones favoritas desde el móvil o el ordenador, con una experiencia cuidada y parecida a la de las grandes plataformas, pero con identidad propia.

> Proyecto personal de **Alex Arteta Ibañez**, pensado para amigos y familiares. La música se busca y reproduce desde fuentes públicas como YouTube Music y Audius; spotiSong no aloja archivos de audio propios.

## ✨ Qué puedes hacer

- **Escuchar sin límites de catálogo**: buscador, tendencias, exploración por géneros, páginas de artista y de álbum con carátulas nítidas.
- **Inicio hecho para ti**: escuchado hace poco, favoritos, mixes diarios, radio infinita y recomendaciones según tu gusto.
- **Radios en vivo**: miles de emisoras reales de España, Colombia y todo el mundo, con búsqueda, países, géneros, las más sonadas, favoritas y recientes. El directo suena en el reproductor de spotiSong con distintivo EN VIVO, sin cola ni descargas.
- **Tu biblioteca**: listas propias, colaborativas e inteligentes, importar listas y “Me gusta”.
- **Reproductor completo**: cola editable y relacionada por género, crossfade configurable, aleatorio, repetir, letras sincronizadas, ecualizador, temporizador de apagado y modo DJ.
- **Tu personalidad musical**: descubre tu arquetipo y tu alma gemela musical con match privado, la actividad de tus amigos y duelos de canciones.
- **Wrapped dinámico**: tu resumen en formato historia animada, con tus minutos, canciones y artistas más escuchados.
- **Concursos**: vota por tus artistas favoritos en los concursos que lance el administrador.
- **A tu manera**: 7 idiomas, colores y temas por usuario, privacidad, notificaciones y configuración completa de cuenta.
- **Soporte dentro de la app**: asistente con preguntas frecuentes y chat con el administrador.

## 💚 Gratis, con ventajas Premium por donar

spotiSong es **gratis para todo el mundo**. No hay suscripción obligatoria ni muros de pago para escuchar música.

Si te gusta el proyecto y quieres apoyarlo, puedes **donar voluntariamente** y, como agradecimiento, se te activa el perfil **Premium 👑** durante un tiempo. La donación ayuda a mantener los servidores y seguir mejorando la app.

|  | Gratis | Premium 👑 |
|---|---|---|
| Escuchar música, buscar y crear listas | ✅ | ✅ |
| Calidad de audio | Baja y normal | **Alta** |
| Crossfade | Hasta 4 s | **Hasta 12 s** |
| Descargas sin conexión | — | ✅ |
| Listas inteligentes | 2 | **Ilimitadas** |
| Importar canciones | 10 por vez | **30 por vez** |
| Logo personalizado | — | ✅ |
| Avisos de donación | Sí | **Sin avisos** |
| Corona en tu perfil y soporte prioritario | — | ✅ |
| Match con tu alma gemela musical 💘 | Solo aviso de que te dieron match | **Dar y aceptar match** |

### Cómo donar

Desde la propia app, en el botón de donar, puedes elegir:

- 🌍 **General**: tarjeta con [Ko-fi](https://ko-fi.com/spotisong) o [PayPal](https://paypal.me/spotisong)
- 🇪🇸 **España**: Bizum
- 🇨🇴 **Colombia**: Nequi

Al confirmar “Ya doné”, tu solicitud queda ligada a tu cuenta y el administrador activa tu Premium tras revisar la donación. ¡Gracias por apoyar spotiSong! 💚

## 🆕 Novedades

- **Radios en vivo 📻**: nueva sección con emisoras de España, Colombia y el resto del mundo desde el directorio público [Radio Browser](https://www.radio-browser.info/) (sin clave; spotiSong no raspa webs de radios). Buscador, selector de país, géneros, “más sonadas” por escuchas reales, favoritas y recientes por cuenta, y botón de cargar más. Al tocar una emisora suena en directo en el reproductor propio: pausar y reanudar reconecta al punto actual, sin barra de progreso, crossfade, caché ni descargas, y sin mezclar la radio con tu cola o historial de canciones. El audio HTTPS llega directo de la emisora a tu dispositivo; los streams HTTP antiguos pasan por un proxy propio autenticado y limitado, validado contra destinos privados, para que el navegador no los bloquee por contenido mixto. Alguna emisora puede fallar, sonar solo en su país o usar un formato que tu navegador no reproduce (por ejemplo HLS fuera de Safari); en ese caso spotiSong te lo dice y puedes elegir otra.
- **Caché automática en el dispositivo**: lo que escuchas más de 30 segundos se guarda en el móvil u ordenador (máximo 500 MB, borrando lo menos reciente) y la siguiente vez suena desde ahí, sin pedirlo a YouTube ni a Render. Se puede desactivar y vaciar en Configuración; las descargas Premium usan la misma caché y también se reproducen desde ella.
- **YouTube más prudente en la nube**: proveedor PO token `bgutil` dentro del contenedor (solo `127.0.0.1`), espera de arranque con reintentos para no perder el PO token por una carrera al iniciar, pocos clientes por canción, una resolución cada vez, deduplicación de peticiones, yt-dlp sin reintentos internos ante un rechazo (un intento por cliente, sin machacar una IP ya limitada) y pausa interna de 30-60 minutos tras un bloqueo o HTTP 429. Los logs nunca imprimen PO tokens, cookies ni URLs firmadas.
- **Anuncios sin acoso**: como máximo un anuncio modal al día por cuenta; marcarlo leído no abre otro, cerrarlo lo pospone 24 horas y el resto queda en la campana.
- **Administradores con reautenticación**: el rol ya no se cambia desde el listado; dentro de “Gestionar usuario” hay que confirmar y escribir la contraseña del superadministrador, verificada en el servidor.
- **Móvil más intuitivo**: desliza desde el borde izquierdo para abrir el menú, toca fuera o desliza a la izquierda para cerrarlo; barra superior compatible con la isla dinámica de iPhone y sin zoom automático al tocar el buscador.

- **Alma gemela con match privado 💘**: el nombre de tu alma gemela nunca se muestra sin permiso. Solo los usuarios Premium pueden dar match, una única vez y con aviso previo de que su nombre se mostrará si la otra persona acepta. Si eres gratis solo sabrás que alguien te dio match, sin ver quién, hasta ser Premium. Los nombres solo se revelan tras la aceptación de ambos, y nunca se expone el correo de nadie.
- **Wrapped en historia animada**: resumen a pantalla completa que avanza solo o con toques, con tus minutos, canciones y artistas más escuchados.
- **Donación en 3 pasos ligada a tu cuenta**: elige método (Ko-fi, PayPal, Bizum o Nequi), dona y confirma; tu solicitud Premium queda registrada sin duplicados.
- **Anuncios al iniciar sesión**, soporte limpio con preguntas frecuentes y respuesta del administrador en la burbuja, y panel de administración exclusivo del superadministrador.
- **Privacidad por usuario**: historial de búsqueda, notificaciones, idioma, colores y configuración son individuales por cuenta.

## 🛠️ Tecnología

- **Backend**: Node.js 22 + Express 5 + Mongoose 9
- **Base de datos**: MongoDB Atlas
- **Frontend**: Vanilla JS (SPA/PWA), sin frameworks
- **Fuentes de música**: YouTube Music (`youtubei.js` + `yt-dlp`) y Audius
- **Radios en vivo**: directorio público Radio Browser; audio directo de cada emisora
- **Letras**: LRCLIB
- **Contenedores**: Docker / Podman

## 🚀 Puesta en marcha

```bash
cp .env.example .env   # rellena tus valores reales; nunca subas el .env
podman compose up -d --build
```

La app queda en `http://localhost:3000`. El primer administrador se define con `SUPERADMIN_EMAIL` en el `.env` y accede al panel desde su perfil.

En servidores en la nube (Render, VPS) YouTube puede bloquear la reproducción pidiendo iniciar sesión por venir de una IP de centro de datos. En ese caso define `YT_COOKIES_B64` con un `cookies.txt` de una cuenta secundaria de YouTube codificado en base64; `yt-dlp` lo usará para resolver el audio. No uses tu cuenta principal. La imagen Docker usa Node 22, instala `yt-dlp[default]` (con los scripts EJS para los desafíos JavaScript actuales de YouTube) y arranca el proveedor PO token `bgutil` 2.0.2 junto a la app, escuchando solo en `127.0.0.1:4416`; el plugin de yt-dlp y el servidor van fijados a la misma versión. Variables opcionales: `YT_POT_ENABLED=false` lo desactiva, `YT_POT_PORT` cambia el puerto interno, `YT_POT_PROVIDER_URL` apunta a otro proveedor local y `YT_CIRCUIT_MINUTES` (30-60) ajusta la pausa tras un bloqueo. El PO token mejora la legitimidad de la petición, pero no garantiza que YouTube acepte una IP de centro de datos; por eso la primera reproducción puede seguir fallando en algunos alojamientos, mientras que las canciones ya guardadas en la caché del dispositivo y Audius siguen sonando.

## 🔐 Seguridad

- Contraseñas con scrypt y sal; tokens de sesión firmados.
- Límites anti-spam en acceso y soporte.
- Panel de administración solo para el superadministrador, también en el servidor; conceder o quitar administradores exige confirmación y la contraseña del superadministrador verificada en el servidor.
- Los secretos viven solo en el `.env`, fuera del repositorio (ver `.gitignore`).

## 👤 Autor

Creado por **Alex Arteta Ibañez**.

- LinkedIn: [Alex Arteta Ibañez](https://es.linkedin.com/in/alex-arteta-iba%C3%B1ez)
- Apoya el proyecto: [ko-fi.com/spotisong](https://ko-fi.com/spotisong)
