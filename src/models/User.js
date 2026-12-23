/**
 * @file User.js
 * @description Esquema de Mongoose para la gestión de usuarios en spotiSong.
 * Almacena credenciales de autenticación segura (salt y hash), historial
 * de reproducción sincronizado y preferencias de interacción por géneros.
 */

const { Schema, model } = require('mongoose');

const trackSnap = new Schema({ 
  id: String, 
  source: String, 
  title: String, 
  artist: String, 
  album: String, 
  cover: String, 
  duration: Number,
  genre: String,
  streamUrl: String,
  shareUrl: String
}, { _id: false });

module.exports = model('User', new Schema({
  displayName: {
    type: String,
    trim: true,
    maxlength: 40,
    default: ''
  },
  username: {
    type: String, 
    required: true, 
    unique: true, 
    lowercase: true, 
    trim: true, 
    minlength: 3, 
    maxlength: 24 
  },
  email: {
    type: String,
    unique: true,
    sparse: true, 
    lowercase: true, 
    trim: true 
  },
  role: {
    type: String,
    enum: ['user', 'admin', 'superadmin'],
    default: 'user'
  },
  premium: {
    active: { type: Boolean, default: false },
    since: { type: Date },
    until: { type: Date },
    source: { type: String, default: '' }
  },
  disabled: {
    type: Boolean,
    default: false
  },
  salt: { 
    type: String, 
    required: true 
  },
  hash: { 
    type: String, 
    required: true 
  },
  settings: {
    autoplay: { type: Boolean, default: true },
    crossfadeSeconds: { type: Number, default: 4, min: 0, max: 12 },
    audioQuality: { type: String, enum: ['low', 'normal', 'high'], default: 'normal' },
    downloadQuality: { type: String, enum: ['normal', 'high'], default: 'normal' },
    autoAudioCache: { type: Boolean, default: true },
    showActivity: { type: Boolean, default: true },
    privateSession: { type: Boolean, default: false },
    notifyDonations: { type: Boolean, default: true },
    notifyContests: { type: Boolean, default: true },
    notifySupport: { type: Boolean, default: true },
    explicitContent: { type: Boolean, default: true },
    language: { type: String, default: 'es' },
    themeColor: { type: String, default: '#1ed760' },
    themeMode: { type: String, enum: ['dark', 'midnight', 'warm', 'light'], default: 'dark' },
    logo: { type: String, default: '' }
  },
  announcementState: {
    read: { type: [{ type: Schema.Types.ObjectId, ref: 'Announcement' }], default: [] },
    lastModalAt: { type: Date, default: null },
    snoozedUntil: { type: Date, default: null }
  },
  resetTokenHash: { type: String, default: '' },
  resetTokenExpires: { type: Date, default: null },
  excludedTracks: { type: [String], default: [] },
  history: { 
    type: [new Schema({ track: trackSnap, at: { type: Date, default: Date.now } }, { _id: false })], 
    default: [] 
  },
  preferences: {
    genres: {
      type: Map,
      of: Number,
      default: {}
    },
    artists: {
      type: Map,
      of: Number,
      default: {}
    },
    lastInteractions: [{
      trackId: String,
      genre: String,
      timestamp: { type: Date, default: Date.now }
    }]
  }
}, { timestamps: true }));