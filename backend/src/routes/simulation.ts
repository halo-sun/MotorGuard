import { Router } from 'express';
import { jwtAuth, requireRole } from '../middleware/auth';
import {
  SCENARIOS,
  type Scenario,
  simulationStatus,
  startSimulation,
  stopSimulation,
  setScenario,
  simulationTick,
  disconnectSimulation,
  reconnectSimulation,
  isSimulationRunning,
} from '../services/simulation';

const router = Router();

function parseScenario(value: unknown): Scenario | null {
  if (typeof value !== 'string') return null;
  return (SCENARIOS as readonly string[]).indexOf(value) !== -1 ? (value as Scenario) : null;
}

router.get('/status', jwtAuth, (_req, res) => {
  try {
    res.json(simulationStatus());
  } catch (err) {
    console.error('simulation.status error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to load simulation status.' } });
  }
});

router.post('/start', jwtAuth, requireRole('ADMIN'), (req, res) => {
  try {
    const body = req.body || {};
    const scenario = parseScenario(body.mode) || 'NORMAL';
    startSimulation(scenario);
    res.json({ ...simulationStatus(), message: 'Simulation mode activated. Readings are labelled SIMULATED.' });
  } catch (err) {
    console.error('simulation.start error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to start simulation.' } });
  }
});

router.post('/stop', jwtAuth, requireRole('ADMIN'), (_req, res) => {
  try {
    stopSimulation();
    res.json({ ...simulationStatus(), message: 'Simulation mode stopped.' });
  } catch (err) {
    console.error('simulation.stop error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to stop simulation.' } });
  }
});

router.post('/scenario', jwtAuth, requireRole('ADMIN', 'OPERATOR'), (req, res) => {
  try {
    const scenario = parseScenario((req.body || {}).mode);
    if (!scenario) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'mode must be one of: ' + SCENARIOS.join(', ') + '.' } });
      return;
    }
    if (!isSimulationRunning()) {
      startSimulation(scenario);
    } else {
      setScenario(scenario);
      simulationTick();
    }
    res.json({ ...simulationStatus(), scenario, message: 'Scenario set to ' + scenario + '.' });
  } catch (err) {
    console.error('simulation.scenario error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to set simulation scenario.' } });
  }
});

router.post('/disconnect', jwtAuth, requireRole('ADMIN', 'OPERATOR'), (_req, res) => {
  try {
    if (!isSimulationRunning()) {
      res.status(409).json({ error: { code: 'SIMULATION_NOT_RUNNING', message: 'Start simulation before simulating a disconnection.' } });
      return;
    }
    disconnectSimulation();
    res.json({ ...simulationStatus(), message: 'Simulated device disconnected.' });
  } catch (err) {
    console.error('simulation.disconnect error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to disconnect simulated device.' } });
  }
});

router.post('/reconnect', jwtAuth, requireRole('ADMIN', 'OPERATOR'), (_req, res) => {
  try {
    reconnectSimulation();
    res.json({ ...simulationStatus(), message: 'Simulated device reconnected.' });
  } catch (err) {
    console.error('simulation.reconnect error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to reconnect simulated device.' } });
  }
});

router.post('/step', jwtAuth, requireRole('ADMIN', 'OPERATOR'), (req, res) => {
  try {
    if (!isSimulationRunning()) {
      res.status(409).json({ error: { code: 'SIMULATION_NOT_RUNNING', message: 'Start simulation before generating readings.' } });
      return;
    }
    const explicit = (req.body || {}).vibrationValue;
    let value: number | undefined;
    if (explicit !== undefined && explicit !== null) {
      const parsed = Number(explicit);
      if (!Number.isFinite(parsed) || parsed < 0) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'vibrationValue must be a non-negative finite number.' } });
        return;
      }
      value = parsed;
    }
    res.json({ ...simulationStatus(), lastResult: simulationTick(value) });
  } catch (err) {
    console.error('simulation.step error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to generate a simulated reading.' } });
  }
});

export { router as simulationRoutes };
