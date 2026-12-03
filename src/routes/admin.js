import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { pool } from '../db.js';
import { config } from '../config.js';
import { DESIGNATIONS } from '../constants.js';
import { districtSet } from '../geo.js';
import { requireAuth } from '../middleware.js';
import { ah } from '../util.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many attempts. Please wait a few minutes and try again.' },
});

const safeEqual = (a, b) => {
  const A = Buffer.from(String(a));
  const B = Buffer.from(String(b));
  return A.length === B.length && timingSafeEqual(A, B);
};

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

const registerSchema = z
  .object({
    name: z.string().trim().min(2, 'Enter your name').max(120),
    designation: z.string().trim().min(2, 'Enter your designation').max(120),
    email: z.string().trim().toLowerCase().email('Enter a valid email').max(160),
    mobile: z
      .string()
      .transform((s) => s.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, ''))
      .pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number')),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9_.]{4,30}$/, 'Username: 4-30 letters, numbers, dot or underscore'),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(72)
      .regex(/[A-Za-z]/, 'Password needs at least one letter')
      .regex(/\d/, 'Password needs at least one number'),
    confirmPassword: z.string(),
    registerCode: z.string().optional(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

const sign = (a) =>
  jwt.sign({ sub: a.id, u: a.username, n: a.name }, config.jwtSecret, { algorithm: 'HS256', expiresIn: '12h' });

// ---------- public admin endpoints ----------
router.get(
  '/register-info',
  ah(async (_req, res) => {
    const [[{ c }]] = await pool.query('SELECT COUNT(*) AS c FROM admins');
    res.json({ codeRequired: !!config.registerCode, closed: !config.registerCode && c > 0 });
  })
);

router.post(
  '/register',
  authLimiter,
  ah(async (req, res) => {
    const p = registerSchema.safeParse(req.body);
    if (!p.success) {
      return res.status(400).json({ message: 'Please check the highlighted fields.', fields: p.error.flatten().fieldErrors });
    }
    const v = p.data;

    const [[{ c }]] = await pool.query('SELECT COUNT(*) AS c FROM admins');
    if (config.registerCode) {
      if (!safeEqual(v.registerCode || '', config.registerCode)) {
        return res.status(403).json({ message: 'Invalid registration code.', fields: { registerCode: ['Invalid registration code'] } });
      }
    } else if (c > 0) {
      return res.status(403).json({ message: 'Registration is closed. Ask an existing admin for access.' });
    }

    const hash = await bcrypt.hash(v.password, 10);
    try {
      await pool.query(
        'INSERT INTO admins (name, designation, email, mobile, username, password_hash) VALUES (?,?,?,?,?,?)',
        [v.name, v.designation, v.email, v.mobile, v.username, hash]
      );
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') {
        const field = /username/i.test(e.sqlMessage || '') ? 'username' : 'email';
        const msg = field === 'username' ? 'Username already taken' : 'Email already registered';
        return res.status(409).json({ message: msg, fields: { [field]: [msg] } });
      }
      throw e;
    }
    res.status(201).json({ message: 'User created. You can sign in now.' });
  })
);

router.post(
  '/login',
  authLimiter,
  ah(async (req, res) => {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!username || !password) return res.status(400).json({ message: 'Enter username and password.' });

    const [rows] = await pool.query('SELECT id, name, username, password_hash FROM admins WHERE username = ? LIMIT 1', [username]);
    const admin = rows[0];
    const ok = await bcrypt.compare(password, admin ? admin.password_hash : DUMMY_HASH);
    if (!admin || !ok) return res.status(401).json({ message: 'Incorrect username or password.' });
    res.json({ token: sign(admin), admin: { id: admin.id, name: admin.name, username: admin.username } });
  })
);

// ---------- protected ----------
router.use(requireAuth);

router.get(
  '/me',
  ah(async (req, res) => {
    const [rows] = await pool.query('SELECT id, name, designation, email, mobile, username FROM admins WHERE id = ?', [req.admin.id]);
    if (!rows[0]) return res.status(401).json({ message: 'Account not found.' });
    res.json(rows[0]);
  })
);

router.get(
  '/summary',
  ah(async (_req, res) => {
    const [rows] = await pool.query(
      'SELECT level, district_no AS districtNo, COUNT(*) AS n FROM employees GROUP BY level, district_no'
    );
    const out = { total: 0, state: 0, districts: {} };
    for (const r of rows) {
      out.total += r.n;
      if (r.level === 'state') out.state += r.n;
      else {
        const slot = (out.districts[r.districtNo] ||= { office: 0, ac: 0 });
        if (r.level === 'district') slot.office += r.n;
        else slot.ac += r.n;
      }
    }
    res.json(out);
  })
);

const COLS = `e.id, e.level, e.district_no AS districtNo, e.ac_no AS acNo, a.name AS acName,
  e.name, e.designation, e.mobile, e.email, e.dob, e.doj, e.address, e.created_at AS createdAt`;

const order = (level) => {
  const idx = new Map(DESIGNATIONS[level].map((d, i) => [d, i]));
  return (a, b) => (idx.get(a.designation) ?? 99) - (idx.get(b.designation) ?? 99) || a.name.localeCompare(b.name);
};

router.get(
  '/state/employees',
  ah(async (_req, res) => {
    const [rows] = await pool.query(`SELECT ${COLS} FROM employees e LEFT JOIN acs a ON a.ac_no = e.ac_no WHERE e.level = 'state'`);
    res.json({ office: rows.sort(order('state')) });
  })
);

router.get(
  '/districts/:no/employees',
  ah(async (req, res) => {
    const no = Number(req.params.no);
    if (!districtSet.has(no)) return res.status(404).json({ message: 'District not found.' });
    const [rows] = await pool.query(
      `SELECT ${COLS} FROM employees e LEFT JOIN acs a ON a.ac_no = e.ac_no
       WHERE e.district_no = ? AND e.level IN ('district','ac')`,
      [no]
    );
    const office = rows.filter((r) => r.level === 'district').sort(order('district'));
    const acs = rows
      .filter((r) => r.level === 'ac')
      .sort((a, b) => a.acNo - b.acNo || order('ac')(a, b));
    res.json({ office, acs });
  })
);

router.get(
  '/employees/:id/photo',
  ah(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).end();
    const [rows] = await pool.query('SELECT photo, photo_mime FROM employees WHERE id = ?', [id]);
    if (!rows[0]) return res.status(404).end();
    res.set({ 'Content-Type': rows[0].photo_mime, 'Cache-Control': 'private, max-age=86400' });
    res.send(rows[0].photo);
  })
);

router.delete(
  '/employees/:id',
  ah(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ message: 'Invalid id.' });
    const [r] = await pool.query('DELETE FROM employees WHERE id = ?', [id]);
    if (!r.affectedRows) return res.status(404).json({ message: 'Employee not found.' });
    res.json({ ok: true });
  })
);

export default router;
