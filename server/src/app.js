import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config, isDatabaseConfigured } from './config.js';
import { query } from './db.js';
import { notFound, errorHandler } from './errors.js';
import authRoutes from './routes/auth.js';
import problemsRoutes from './routes/problems.js';
import judgeRoutes from './routes/judge.js';
import statsRoutes from './routes/stats.js';
export function createApp() {
    const app = express();

    app.use(helmet());
    app.use(cors({ origin: config.clientOrigins, credentials: true }));
    app.use(express.json({ limit: '200kb' }));
    app.use(cookieParser());

    app.get('/api/health', async (_req, res) => {
        if (!isDatabaseConfigured) {
            return res.json({ status: 'ok', db: 'fallback' });
        }
        try {
            await query('SELECT 1');
            res.json({ status: 'ok', db: 'up' });
        } catch (err) {
            res.status(503).json({ status: 'degraded', db: 'down', error: err.message });
        }
    });
    app.use('/api/auth', authRoutes);
    app.use('/api/problems', problemsRoutes);
    app.use('/api', judgeRoutes);
    app.use('/api', statsRoutes);
    app.use(notFound);
    app.use(errorHandler);

    return app;
}