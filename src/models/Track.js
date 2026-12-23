const { Schema, model } = require('mongoose');
// Caché de metadatos. id = "yt:<videoId>", "au:<audiusId>" o "jamendo:<id>"
module.exports = model('Track', new Schema({
  id: { type: String, required: true, unique: true },
  source: { type: String, enum: ['yt', 'au', 'jamendo'], required: true },
  title: String, artist: String, album: String, cover: String, duration: Number, genre: String,
  streamUrl: String, shareUrl: String
}, { timestamps: true }));
