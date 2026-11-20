import './config/load-env';
import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer as createHttpServer } from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import cors from 'cors';
import rateLimit from 'express-rate-limit';

import { env } from './config/env';
import { initStore, closeStore, storeDb } from './database/query';
import { bootstrap } from './config/bootstrap';
import { jwtAuth } from './middleware/auth';
import { verifyJwt } from './auth/jwt';

import { authRoutes } from './routes/auth';
import { healthRoutes } from './routes/health';
import { dashboardRoutes } from './routes/dashboard';
import { telemetryRoutes } from './routes/telemetry';
import { devicesRoutes } from './routes/devices';
import { eventsRoutes } from './routes/events';
import { settingsRoutes } from './routes/settings';
import { telegramRoutes } from './routes/telegram';
import { simulationRoutes } from './routes/simulation';
import { exportRoutes } from './routes/export';

import { evaluateOfflineTransitions, runTelegramRetries, pruneOldData } from './services/event';
import { isConfigured as telegramConfigured } from './telegram/service';
import { setIo, connectedClients } from './sockets/bus';
import { resumeIfEnabled } from './services/simulation';

const app = express();
const httpServer = createHttpServer(app);

const corsOrigin = (env.CORS_ORIGINS || 'http://localhost:5173').split(',').map(s => s.trim());

app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    callback(null, corsOrigin.indexOf(origin) !== -1);
  },
  credentials: true,
}));

app.use(express.json({ limit: '2mb' }));

const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later.' } },
});
app.use('/api/', generalLimiter);

const loginLimiter = rateLimit({
  // Short cooldown so a mistyped password never locks the console for 15 minutes.
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many login attempts. Please try again in 1 minute.' } },
});
app.use('/api/auth/login', loginLimiter);

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled error:', err);
  const status = err.status || 500;
  const code = err.code || 'INTERNAL_ERROR';
  const message = err.message || 'Internal server error';
  res.status(status).json({ error: { code, message } });
});

let io: SocketIOServer | null = null;

function initSocketIo() {
  if (io) return io;
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        callback(null, corsOrigin.indexOf(origin) !== -1);
      },
      methods: ['GET', 'POST'],
    },
  });
  io.on('connection', socket => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (token) {
      const payload = verifyJwt(token);
      if (payload) {
        socket.data.user = payload;
        socket.data.authenticated = true;
      } else {
        socket.data.authenticated = false;
      }
    } else {
      socket.data.authenticated = false;
    }
    if (socket.data.authenticated) {
      socket.emit('connected', { authenticated: true, user: socket.data.user });
    } else {
      // The realtime gateway only serves authenticated dashboard sessions.
      socket.emit('unauthorized', { message: 'A valid JWT is required for realtime updates.' });
      socket.disconnect(true);
      return;
    }
    socket.on('disconnect', () => {
      console.log('Socket.IO client disconnected: ' + socket.id);
    });
  });
  setIo(io);
  return io;
}

app.use('/api', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api', telemetryRoutes);
app.use('/api/devices', devicesRoutes);
app.use('/api/events', eventsRoutes);
app.use('/api/telegram', telegramRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/simulation', simulationRoutes);
app.use('/api/export', exportRoutes);

app.get('/', (_req, res) => {
  res.send('MotorGuard API is running');
});

async function main() {
  try {
    initStore(env.DATABASE_PATH);
    bootstrap();
    initSocketIo();
    const configuredPort = parseInt(env.PORT || '4000', 10);
    const PORT = Number.isFinite(configuredPort) && configuredPort > 0 ? configuredPort : 4000;
    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log('MotorGuard backend listening on http://0.0.0.0:' + PORT);
      console.log('Database: ' + env.DATABASE_PATH);
      console.log('Telegram configured: ' + telegramConfigured());
    });
    startMonitorLoop();
    resumeIfEnabled();
  } catch (err) {
    console.error('Failed to initialize backend:', err);
    process.exit(1);
  }
}

let monitorTimer: NodeJS.Timeout | null = null;

function startMonitorLoop() {
  if (monitorTimer) return;
  monitorTimer = setInterval(async () => {
    try {
      const outcome = evaluateOfflineTransitions();
      if (outcome.devicesMarkedOffline.length) {
        console.log('[monitor] marked offline: ' + outcome.devicesMarkedOffline.join(', '));
      }
      if (outcome.devicesWentOnline.length) {
        console.log('[monitor] went online: ' + outcome.devicesWentOnline.join(', '));
      }
      const retried = await runTelegramRetries();
      if (retried) {
        console.log('[monitor] retried ' + retried + ' telegram log(s)');
      }
      if (io) {
        io.emit('monitor:tick', {
          devicesMarkedOffline: outcome.devicesMarkedOffline,
          devicesWentOnline: outcome.devicesWentOnline,
          telegramRetries: retried,
          timestamp: new Date().toISOString(),
        });
      }
    } catch (err) {
      console.error('[monitor] tick error:', err);
    }
  }, 10000);
  // Retention only needs to run occasionally, not on every monitor tick.
  setInterval(pruneOldData, 60 * 60 * 1000).unref();
  console.log('[monitor] tick loop started (interval: 10s)');
}

async function shutdown() {
  console.log('Shutting down MotorGuard...');
  if (monitorTimer) {
    clearInterval(monitorTimer);
    monitorTimer = null;
  }
  if (io) {
    await io.close();
    io = null;
  }
  try {
    closeStore();
  } catch (err) {
    console.error('Error closing database:', err);
  }
  httpServer.close(() => {
    console.log('HTTP server closed.');
    process.exit(0);
  });
  setTimeout(() => {
    console.error('Forced shutdown after timeout.');
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

main();
