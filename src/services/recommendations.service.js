const Track = require('../models/Track');
const User = require('../models/User');

// Registrar interacción de forma segura
exports.trackInteraction = async (userId, trackId) => {
  try {
    if (!userId || !trackId) return;
    const track = await Track.findOne({ id: trackId });
    if (!track || !track.genre) return;

    const user = await User.findById(userId);
    if (!user) return;

    if (!user.preferences) user.preferences = { genres: new Map(), lastInteractions: [] };
    if (!user.preferences.genres) user.preferences.genres = new Map();

    const currentCount = user.preferences.genres.get(track.genre) || 0;
    user.preferences.genres.set(track.genre, currentCount + 1);

    user.preferences.lastInteractions.push({ trackId, genre: track.genre, timestamp: new Date() });
    if (user.preferences.lastInteractions.length > 50) {
      user.preferences.lastInteractions = user.preferences.lastInteractions.slice(-50);
    }
    await user.save();
  } catch (e) {
    console.error('Error registrando interacción:', e.message);
  }
};

// Generar feed personalizado con respaldo automático
exports.getPersonalizedFeed = async (userId) => {
  try {
    if (!userId) {
      return await Track.find().limit(20).lean();
    }

    const user = await User.findById(userId).lean();
    if (!user || !user.preferences || !user.preferences.genres) {
      return await Track.find().limit(20).lean();
    }

    let userGenres = [];
    const genres = user.preferences.genres;
    if (genres instanceof Map || typeof genres.entries === 'function') {
      userGenres = Array.from(genres.entries());
    } else if (genres && typeof genres === 'object') {
      userGenres = Object.entries(genres);
    }

    if (userGenres.length === 0) {
      return await Track.find().limit(20).lean();
    }

    userGenres.sort((a, b) => b[1] - a[1]);
    const topGenres = userGenres.slice(0, 3).map(entry => entry[0]);

    const recommendedTracks = await Track.find({ genre: { $in: topGenres } }).limit(20).lean();
    
    if (!recommendedTracks || recommendedTracks.length === 0) {
      return await Track.find().limit(20).lean();
    }

    return recommendedTracks;
  } catch (error) {
    console.error('Error en getPersonalizedFeed:', error.message);
    
    return await Track.find().limit(20).lean();
  }
};