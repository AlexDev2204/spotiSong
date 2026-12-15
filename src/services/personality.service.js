const User = require('../models/User');
const Playlist = require('../models/Playlist');
const Track = require('../models/Track');

const entries = value => {
  if (!value) return [];
  if (value instanceof Map || typeof value.entries === 'function') return [...value.entries()];
  return Object.entries(value);
};
const bump = (map, key, points = 1) => {
  if (key) map.set(key, (map.get(key) || 0) + points);
};
const top = (map, n = 5) => [...map.entries()]
  .sort((a, b) => b[1] - a[1]).slice(0, n)
  .map(([name, score]) => ({ name, score: Math.round(score * 10) / 10 }));

// Arquetipos según el género dominante
const ARCHETYPES = [
  { match: /reguet|reggaeton|latin|urbano|dembow/, name: 'Alma fiestera', emoji: '🔥',
    text: 'Vives la música con el cuerpo: ritmo, calle y buena vibra. Tu lista ideal empieza fuerte y no baja nunca.',
    energy: 95 },
  { match: /rock|metal|punk|grunge/, name: 'Espíritu rebelde', emoji: '🎸',
    text: 'Guitarras, actitud y cero postureo. Escuchas música que dice algo, aunque incomode.',
    energy: 85 },
  { match: /jazz|blues|clasica|clásica|classical|instrumental/, name: 'Alma sofisticada', emoji: '🎷',
    text: 'Paladar fino y paciencia: disfrutas los matices que otros ni notan. La música, para ti, se saborea.',
    energy: 40 },
  { match: /electr|house|techno|edm|dance|trance/, name: 'Alma nocturna', emoji: '🌙',
    text: 'Tu hora favorita empieza cuando los demás duermen. Beats largos, luces bajas y a fluir.',
    energy: 90 },
  { match: /hip|rap|trap/, name: 'Alma urbana', emoji: '🎤',
    text: 'Letras con historia y flow propio. Valoras la autenticidad por encima de todo.',
    energy: 80 },
  { match: /indie|alternat|folk|acust/, name: 'Alma soñadora', emoji: '🌿',
    text: 'Buscas canciones que parezcan escritas para ti. Melancolía bonita y descubrimientos constantes.',
    energy: 50 },
  { match: /chill|lofi|ambient|relax|medit/, name: 'Alma zen', emoji: '🍃',
    text: 'La música es tu refugio: calma, foco y buen rollo sin estridencias.',
    energy: 25 },
  { match: /pop|k-pop|kpop/, name: 'Alma luminosa', emoji: '✨',
    text: 'Estribillos que se pegan y energía contagiosa. Sabes perfectamente qué suena y qué va a sonar.',
    energy: 75 },
  { match: /salsa|bachata|merengue|cumbia|vallenato/, name: 'Alma tropical', emoji: '🌴',
    text: 'Sabor, pareja y pista llena. Para ti la música se baila o no se entiende.',
    energy: 92 },
  { match: /country|ranchera|regional/, name: 'Alma raíz', emoji: '🤠',
    text: 'Historias de verdad y sentimiento sin filtros. Lo tuyo es lo auténtico.',
    energy: 60 }
];
const FALLBACK = { name: 'Alma ecléctica', emoji: '🎧',
  text: 'No te casas con ningún género: tu personalidad musical es mezclar sin miedo. Cada día, una versión distinta de ti.',
  energy: 65 };

async function profile(user) {
  const [favorites, cached] = await Promise.all([
    Playlist.findOne({ owner: user._id, isFavorites: true }).select('tracks').lean(),
    Track.find({ id: { $in: (user.history || []).map(h => h.track?.id).filter(Boolean) } })
      .select('id genre').lean()
  ]);
  const genreById = new Map(cached.map(t => [t.id, t.genre]));
  const genres = new Map(), artists = new Map();
  const playedIds = new Set();
  let night = 0;

  (user.history || []).forEach((h, i, all) => {
    const t = h.track || {};
    const recency = 1 + i / Math.max(1, all.length);
    bump(artists, t.artist, 2 * recency);
    bump(genres, t.genre || genreById.get(t.id), 2 * recency);
    if (t.id) playedIds.add(t.id);
    const hour = h.at ? new Date(h.at).getHours() : null;
    if (hour !== null && (hour >= 22 || hour < 6)) night++;
  });
  (favorites?.tracks || []).forEach(t => {
    bump(artists, t.artist, 4);
    bump(genres, t.genre || genreById.get(t.id), 4);
  });
  entries(user.preferences?.artists).forEach(([a, n]) => bump(artists, a, Math.min(n, 10)));
  entries(user.preferences?.genres).forEach(([g, n]) => bump(genres, g, Math.min(n, 10)));

  const plays = (user.history || []).length;
  const uniqueArtists = artists.size;
  return { genres, artists, plays, uniqueArtists, night,
    favorites: (favorites?.tracks || []).length, playedIds };
}

const cosine = (a, b) => {
  let dot = 0, na = 0, nb = 0;
  for (const [k, v] of a) { na += v * v; if (b.has(k)) dot += v * b.get(k); }
  for (const v of b.values()) nb += v * v;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
};

exports.getPersonality = async userId => {
  const user = await User.findById(userId).select('displayName username history preferences').lean();
  if (!user) return null;
  const me = await profile(user);
  const topGenres = top(me.genres);
  const topArtists = top(me.artists);
  const dominant = topGenres[0]?.name || '';
  const archetype = ARCHETYPES.find(a => a.match.test(dominant.toLowerCase())) || FALLBACK;

  const diversity = me.plays ? Math.min(100, Math.round(me.uniqueArtists / me.plays * 140)) : 0;
  const loyalty = me.plays ? Math.max(0, 100 - diversity) : 0;
  const traits = [
    { name: 'Energía', value: archetype.energy },
    { name: 'Diversidad', value: diversity },
    { name: 'Fidelidad a tus artistas', value: loyalty },
    { name: 'Nocturnidad', value: me.plays ? Math.round(me.night / me.plays * 100) : 0 },
    { name: 'Coleccionismo', value: Math.min(100, me.favorites * 4) }
  ];

  // Alma gemela: otro usuario con gustos más parecidos (solo nombre y %)
  const others = await User.find({ _id: { $ne: userId } })
    .select('displayName username history preferences').limit(50).lean();
  let soulmate = null;
  for (const other of others) {
    const theirs = await profile(other);
    if (!theirs.plays && !theirs.favorites) continue;
    const score = Math.round((cosine(me.artists, theirs.artists) * 0.7 +
      cosine(me.genres, theirs.genres) * 0.3) * 100);
    if (score > 0 && (!soulmate || score > soulmate.score)) {
      const shared = topArtists.map(a => a.name)
        .filter(name => theirs.artists.has(name)).slice(0, 3);
      soulmate = {
        name: other.displayName || other.username,
        score, sharedArtists: shared,
        theirGenre: top(theirs.genres, 1)[0]?.name || ''
      };
    }
  }

  return {
    ready: me.plays >= 5 || me.favorites >= 3,
    plays: me.plays,
    favorites: me.favorites,
    archetype: { name: archetype.name, emoji: archetype.emoji, text: archetype.text },
    topGenre: dominant,
    topGenres, topArtists, traits, soulmate
  };
};
