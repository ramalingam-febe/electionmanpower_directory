import jwt from 'jsonwebtoken';
import { config } from './config.js';

export function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) return res.status(401).json({ message: 'Please sign in.' });
  try {
    const p = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    req.admin = { id: p.sub, username: p.u, name: p.n };
    next();
  } catch {
    res.status(401).json({ message: 'Session expired. Please sign in again.' });
  }
}

export function errorHandler(err, req, res, _next) {
  if (err?.message === 'Origin not allowed') return res.status(403).json({ message: 'Origin not allowed.' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ message: 'Upload is too large.' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid request body.' });
  console.error(err);
  res.status(500).json({ message: 'Something went wrong on the server. Please try again.' });
}
