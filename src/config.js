import 'dotenv/config';

const isProd = process.env.NODE_ENV === 'production';

function must(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing required env var: ${name}`);
    process.exit(1);
  }
  return v;
}

export const config = {
  isProd,
  port: Number(process.env.PORT || 4000),
  jwtSecret: isProd ? must('JWT_SECRET') : process.env.JWT_SECRET || 'dev-only-secret-change-me',
  registerCode: (process.env.REGISTER_CODE || '').trim(),
  allowedOrigins: (process.env.CLIENT_ORIGINS || 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean),
  db: {
    host: must('DB_HOST'),
    port: Number(process.env.DB_PORT || 4000),
    user: must('DB_USER'),
    password: process.env.DB_PASSWORD || '',
    database: must('DB_NAME'),
    ssl: process.env.DB_SSL !== 'false',
  },
};
