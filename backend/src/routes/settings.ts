import { Router } from 'express';
import type { AppContext } from '../context.js';
import { requirePermission, requireRole, STAFF_ROLES } from '../auth/auth.js';
import { asyncHandler } from '../utils/errors.js';
import { DEFAULT_PRIORITY_RULES, PRIORITY_LABELS } from '../services/priority.js';
import { DEFAULT_RISK_THRESHOLDS, RISK_DISCLAIMER } from '../services/risk.js';
import { systemStatus } from './health.js';

export function settingsRoutes(ctx: AppContext) {
  const r = Router();

  r.get('/', requireRole(...STAFF_ROLES), asyncHandler(async (_req, res) => {
    res.json({
      priorityRules: await ctx.settings.priorityRules(),
      priorityLabels: PRIORITY_LABELS,
      riskThresholds: await ctx.settings.riskThresholds(),
      riskDisclaimer: RISK_DISCLAIMER,
      defaults: { priorityRules: DEFAULT_PRIORITY_RULES, riskThresholds: DEFAULT_RISK_THRESHOLDS },
      system: await systemStatus(ctx),
    });
  }));

  r.put('/priority-rules', requirePermission('manageSettings'), asyncHandler(async (req, res) => {
    const value = await ctx.settings.setPriorityRules(req.body, req.user!.id);
    ctx.realtime.change('settings', 'updated');
    res.json({ priorityRules: value });
  }));

  r.put('/risk-thresholds', requirePermission('manageSettings'), asyncHandler(async (req, res) => {
    const value = await ctx.settings.setRiskThresholds(req.body, req.user!.id);
    ctx.realtime.change('settings', 'updated');
    res.json({ riskThresholds: value });
  }));

  return r;
}
