const { Schema, model } = require('mongoose');
// Caché de metadatos. id = "yt:<videoId>" o "au:<audiusId>"
module.exports = model('Track', new Schema({
  id: { type: String, required: true, unique: true },
  source: { type: String, enum: ['yt', 'au'], required: true },
  title: String, artist: String, album: String, cover: String, duration: Number, genre: String
}, { timestamps: true }));
