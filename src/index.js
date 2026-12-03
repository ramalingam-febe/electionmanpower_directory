import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { config } from './config.js';
import { initDb } from './schema.js';
import publicRoutes from './routes/public.js';
import adminRoutes from './routes/admin.js';
import { errorHandler } from './middleware.js';

const app = express();
app.set('trust proxy', 1); // Render sits behind a proxy
app.disable('x-powered-by');

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(
  cors({
    origin(origin, cb) {
      if (!origin || config.allowedOrigins.includes('*') || config.allowedOrigins.includes(origin)) return cb(null, true);
      cb(new Error('Origin not allowed'));
    },
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
  })
);
app.use(compression());
app.use(express.json({ limit: '1mb' }));

app.get('/', (_req, res) => res.json({ service: 'manpower-directory-api', ok: true }));
app.use('/api', publicRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', (_req, res) => res.status(404).json({ message: 'Not found' }));
app.use(errorHandler);

async function start() {
  // TiDB Serverless can take a moment to wake up: retry a few times.
  for (let i = 1; i <= 6; i++) {
    try {
      await initDb();
      break;
    } catch (e) {
      console.error(`DB init failed (attempt ${i}/6): ${e.message}`);
      if (i === 6) process.exit(1);
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  app.listen(config.port, () => console.log(`API listening on :${config.port}`));
}
start();
