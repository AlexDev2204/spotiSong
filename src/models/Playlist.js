const { Schema, model } = require('mongoose');
const trackSnap = new Schema({ id: String, source: String, title: String, artist: String, album: String, cover: String, duration: Number, genre: String, streamUrl: String, shareUrl: String }, { _id: false });
module.exports = model('Playlist', new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, maxlength: 60 },
  description: { type: String, maxlength: 300, default: '' },
  isFavorites: { type: Boolean, default: false },
  collaborators: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
  smart: {
    enabled: { type: Boolean, default: false },
    genre: { type: String, default: '' },
    artist: { type: String, default: '' },
    source: { type: String, enum: ['catalog', 'favorites', 'history'], default: 'catalog' }
  },
  tracks: { type: [trackSnap], default: [] }
}, { timestamps: true }));
