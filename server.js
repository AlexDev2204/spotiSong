require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const jamendo = require('./src/services/jamendo.service');

const app = express();
app.use(cors());
app.use(express.json({ limit: '100kb' }));

app.use('/api/auth', require('./src/routes/auth.routes'));
app.use('/api/music', require('./src/routes/music.routes'));
app.use('/api/radio', require('./src/routes/radio.routes'));
app.use('/api/jamendo', require('./src/routes/jamendo.routes'));
app.use('/api/podcasts', require('./src/routes/podcast.routes'));
app.use('/api/library', require('./src/routes/library.routes'));
app.use('/api/admin', require('./src/routes/admin.routes'));

app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, p) => res.setHeader('Cache-Control',
    /\.(html|js|json)$/.test(p) ? 'no-cache' : 'public, max-age=3600')
}));
app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Error interno del servidor' });
});

const PORT = process.env.PORT || 3000;
if (!process.env.MONGODB_URI) {
  console.error('Error en la definicion de las variables de entorno');
  process.exit(1);
}

let server;
mongoose.connect(process.env.MONGODB_URI)
  .then(() => console.log('Conectado a BD'))
  .then(() => {
    server = app.listen(PORT, () => {
      console.log(`spotiSong en http://localhost:${PORT}`);
      // Solo booleano para diagnóstico en logs: nunca el valor.
      console.log(`Jamendo: configurado ${jamendo.configured() ? 'sí' : 'no'}`);
    });
  })
  .catch(e => { console.error('Error conectando a MongoDB:', e.message); process.exit(1); });

// Apagado limpio: sin esto, Podman espera 10 s y mata el contenedor (SIGKILL)
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    console.log('Cerrando spotiSong…');
    if (server) server.close(() => mongoose.disconnect().finally(() => process.exit(0)));
    else process.exit(0);
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
  