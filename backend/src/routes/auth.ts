import { Router } from 'express';
import { get } from '../database/query';
import { signJwt } from '../auth/jwt';
import { verifyPassword } from '../auth/password';
import { jwtAuth } from '../middleware/auth';

const router = Router();

router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Username and password are required.' } });
      return;
    }
    const row = get<{ id: string; username: string; password_hash: string; role: 'ADMIN' | 'OPERATOR' }>('SELECT id, username, password_hash, role FROM users WHERE username = ?', [username]);
    if (!row || !verifyPassword(password, row.password_hash)) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid credentials.' } });
      return;
    }
    const token = signJwt({ id: row.id, username: row.username, role: row.role });
    res.json({ token, user: { id: row.id, username: row.username, role: row.role, createdAt: '' } });
  } catch (err) {
    console.error('auth.login error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Authentication failed.' } });
  }
});

router.get('/me', jwtAuth, (req, res) => {
  try {
    const user = req.user;
    if (!user) { res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Not authenticated.' } }); return; }
    const row = get<{ created_at: string }>('SELECT created_at FROM users WHERE id = ?', [user.id]);
    res.json({ user: { id: user.id, username: user.username, role: user.role, createdAt: row?.created_at ?? '' } });
  } catch (err) {
    console.error('auth.me error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to load user.' } });
  }
});

router.post('/logout', (req, res) => { res.status(204).send(); });

export { router as authRoutes };
