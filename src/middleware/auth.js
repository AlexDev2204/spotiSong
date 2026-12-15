const crypto = require('crypto');

const SECRET = () => process.env.JWT_SECRET || 'dev-secret-cambiar';
const b64 = b => Buffer.from(b).toString('base64url');

exports.hashPassword = (password, salt = crypto.randomBytes(16).toString('hex')) => ({
  salt,
  hash: crypto.scryptSync(String(password), salt, 64).toString('hex')
});

exports.verifyPassword = (password, salt, hash) => {
  if (!password || !salt || !hash) return false;
  try {
    const a = Buffer.from(crypto.scryptSync(String(password), salt, 64).toString('hex'));
    const b = Buffer.from(String(hash));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
};

exports.sign = uid => {
  const p = b64(JSON.stringify({ uid, exp: Date.now() + 30 * 864e5 }));
  return p + '.' + crypto.createHmac('sha256', SECRET()).update(p).digest('base64url');
};

function verify(token) {
  try {
    const [p, s] = String(token || '').split('.');
    if (!p || !s) return null;
    const ok = crypto.createHmac('sha256', SECRET()).update(p).digest('base64url');
    if (ok.length !== s.length || !crypto.timingSafeEqual(Buffer.from(ok), Buffer.from(s))) return null;
    const d = JSON.parse(Buffer.from(p, 'base64url').toString());
    return d.exp > Date.now() ? d.uid : null;
  } catch {
    return null;
  }
}

exports.requireAuth = (req, res, next) => {
  const h = req.headers.authorization;
  const uid = verify(h && h.startsWith('Bearer ') ? h.slice(7) : req.query.token);
  if (!uid) return res.status(401).json({ error: 'No autorizado' });
  req.uid = uid;
  next();
};
