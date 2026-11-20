import { Router } from 'express';
import { jwtAuth, requireRole } from '../middleware/auth';
import { readSettings, validateAndApplyPatch } from '../services/settings';
import { thresholdsFromSettings } from '../evaluation/conditionEvaluator';

const router = Router();

router.get('/', jwtAuth, (req, res) => {
  try {
    const settings = readSettings();
    res.json({
      settings,
      thresholdScope: 'BACKEND',
      notes: {
        thresholds: 'Backend alert thresholds only. LM393 comparator thresholds are set physically with RV1/RV2 and are not synchronized automatically.',
        telegram: 'Outbound delivery additionally requires TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID and TELEGRAM_ENABLED.',
      },
    });
  } catch (err) {
    console.error('settings.list error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to load settings.' } });
  }
});

router.put('/', jwtAuth, requireRole('ADMIN'), (req, res) => {
  try {
    const patch = req.body || {};
    if (Object.keys(patch).length === 0) {
      return res.json({ settings: readSettings() });
    }
    const result = validateAndApplyPatch(patch);
    if (!result.ok) {
      return res.status(422).json({ error: { code: result.code, message: result.message, details: result.details } });
    }
    res.json({ settings: result.settings });
  } catch (err) {
    console.error('settings.update error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to update settings.' } });
  }
});

export { router as settingsRoutes };
