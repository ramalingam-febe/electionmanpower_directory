import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { pool } from '../db.js';
import { DESIGNATIONS } from '../constants.js';
import { districtSet, acToDistrict } from '../geo.js';
import { ah, parseISODate, todayIST, ageOn, cmpDate } from '../util.js';

const router = Router();

const submitLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many submissions from this network. Please try again later.' },
});

const schema = z.object({
  level: z.enum(['state', 'district', 'ac']),
  districtNo: z.coerce.number().int().positive().nullable().optional(),
  acNo: z.coerce.number().int().positive().nullable().optional(),
  designation: z.string().trim().min(1).max(80),
  name: z
    .string()
    .trim()
    .min(2, 'Enter the full name')
    .max(120)
    .regex(/^[\p{L}\p{M}][\p{L}\p{M}.\s'-]*$/u, 'Use letters only'),
  mobile: z
    .string()
    .transform((s) => s.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, ''))
    .pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number')),
  email: z.string().trim().toLowerCase().email('Enter a valid email').max(160),
  dob: z.string(),
  doj: z.string(),
  address: z.string().trim().min(10, 'Enter the full address').max(500),
  photo: z.string().max(700_000),
});

function decodePhoto(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 1000 || buf.length > 350_000) return null;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng = buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const isWebp = buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP';
  if (!(isJpeg || isPng || isWebp)) return null;
  return { buf, mime: m[1] };
}

router.get('/health', (_req, res) => res.json({ ok: true }));

router.post(
  '/employees',
  submitLimiter,
  ah(async (req, res) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Please check the highlighted fields.',
        fields: parsed.error.flatten().fieldErrors,
      });
    }
    const d = parsed.data;
    const fail = (field, msg) => res.status(400).json({ message: msg, fields: { [field]: [msg] } });

    // ---- posting rules: state freezes district + AC; district freezes AC ----
    let districtNo = null;
    let acNo = null;
    if (d.level === 'district') {
      if (!d.districtNo || !districtSet.has(d.districtNo)) return fail('districtNo', 'Select a valid district');
      districtNo = d.districtNo;
    } else if (d.level === 'ac') {
      if (!d.acNo || !acToDistrict.has(d.acNo)) return fail('acNo', 'Select a valid AC');
      districtNo = acToDistrict.get(d.acNo);
      if (d.districtNo && d.districtNo !== districtNo) return fail('acNo', 'AC does not belong to the selected district');
      acNo = d.acNo;
    }
    if (!DESIGNATIONS[d.level].includes(d.designation)) {
      return fail('designation', 'Invalid designation for the selected level');
    }

    // ---- dates ----
    const dob = parseISODate(d.dob);
    const doj = parseISODate(d.doj);
    const today = todayIST();
    if (!dob) return fail('dob', 'Enter a valid date of birth');
    if (!doj) return fail('doj', 'Enter a valid date of joining');
    const age = ageOn(dob, today);
    if (age < 18 || age > 75) return fail('dob', 'Age must be between 18 and 75');
    if (cmpDate(doj, today) > 0) return fail('doj', 'Date of joining cannot be in the future');
    if (ageOn(dob, doj) < 18) return fail('doj', 'Date of joining is before the 18th birthday');

    // ---- photo ----
    const photo = decodePhoto(d.photo);
    if (!photo) return fail('photo', 'Upload a valid passport-size photo (JPG/PNG, under 300 KB)');

    try {
      const [r] = await pool.query(
        `INSERT INTO employees
           (level, district_no, ac_no, name, designation, mobile, email, dob, doj, address, photo, photo_mime)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [d.level, districtNo, acNo, d.name, d.designation, d.mobile, d.email, d.dob, d.doj, d.address, photo.buf, photo.mime]
      );
      res.status(201).json({ id: r.insertId, message: 'Thank you! Your details have been saved.' });
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({
          message: 'This mobile number is already registered.',
          fields: { mobile: ['This mobile number is already registered'] },
        });
      }
      throw e;
    }
  })
);

export default router;
