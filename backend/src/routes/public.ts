import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { authMiddleware, requireRole } from '../auth/auth.js';
import { asyncHandler, notFound } from '../utils/errors.js';
import { imageUpload } from '../utils/storage.js';
import { formNumber, lat, lng, optionalText } from '../utils/validation.js';
import { createDisaster } from '../services/disasters.js';
import { createVictim } from '../services/victims.js';
import { confirmByRecipientCode } from '../services/logistics.js';
import { victimSchema } from './victims.js';
import { DISASTER_TYPES, SEVERITIES } from './disasters.js';
import { PRIORITY_LABELS } from '../services/priority.js';

const STATUS_TEXT: Record<string, string> = {
  registered: 'Your request has been received and is waiting for a response team.',
  assistance_assigned: 'A relief team has been assigned to your request.',
  in_progress: 'Assistance is on the way or in progress.',
  assisted: 'Assistance has been provided.',
  closed: 'This request is closed.',
};

/** Endpoints for Public Users and for recipients confirming a delivery without an account. */
export function publicRoutes(ctx: AppContext) {
  const r = Router();
  const upload = imageUpload(ctx.config.maxUploadBytes);
  const limiter = rateLimit({ windowMs: 10 * 60_000, limit: ctx.config.isTest ? 1000 : 40, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'Too many requests. Please wait and try again.' } } });
  const signedIn = authMiddleware(ctx.auth);

  /** Track a request with its secure reference (no login needed; shows no personal data). */
  r.get('/track/:reference', limiter, asyncHandler(async (req, res) => {
    const ref = z.string().trim().regex(/^REQ-[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}$/i, 'Invalid reference format.').parse(req.params.reference).toUpperCase();
    const v = (await ctx.db.query<any>(
      `select v.public_reference, v.assistance_status, v.priority, v.medical_status, v.location_name, v.created_at, v.updated_at, d.title as disaster_title
         from victims v left join disasters d on d.id = v.disaster_id where v.public_reference = $1`,
      [ref],
    )).rows[0];
    if (!v) throw notFound('Request with this reference');
    res.json({
      reference: v.public_reference,
      status: v.assistance_status,
      statusText: STATUS_TEXT[v.assistance_status],
      priority: v.priority,
      priorityLabel: PRIORITY_LABELS[v.priority as keyof typeof PRIORITY_LABELS],
      medicalStatus: v.medical_status,
      location: v.location_name,
      disaster: v.disaster_title,
      submittedAt: v.created_at,
      lastUpdated: v.updated_at,
    });
  }));

  /** Receiving coordinator confirms a delivery with the one-time code. */
  r.post('/confirm-delivery', limiter, upload.single('photo'), asyncHandler(async (req, res) => {
    const body = z
      .object({
        allocation_code: z.string().trim().regex(/^ALC-[A-Z0-9]{6}$/i, 'Enter the delivery code, e.g. ALC-7K2M9Q.'),
        code: z.string().trim().regex(/^\d{6}$/, 'The confirmation code has 6 digits.'),
        quantity_received: formNumber,
        recipient_label: optionalText(120),
        notes: optionalText(1000),
      })
      .parse(req.body);
    const c = await confirmByRecipientCode(ctx, body, req.file?.buffer);
    res.status(201).json({ confirmation: { confirmation_code: c.confirmation_code, quantity_received: c.quantity_received, confirmed_at: c.confirmed_at, has_discrepancy: c.has_discrepancy } });
  }));

  r.get('/delivery/:code', limiter, asyncHandler(async (req, res) => {
    const code = z.string().trim().regex(/^ALC-[A-Z0-9]{6}$/i).parse(req.params.code).toUpperCase();
    const a = (await ctx.db.query<any>(
      `select a.code, a.status, a.quantity, a.destination_name, a.distributed_quantity, r.name as resource_name, r.unit
         from resource_allocations a join resources r on r.id = a.resource_id where a.code = $1`,
      [code],
    )).rows[0];
    if (!a) throw notFound('Delivery');
    res.json({ delivery: a });
  }));

  // ---------------- signed-in public users ----------------
  r.post('/requests', signedIn, requireRole('public', 'admin', 'authority'), asyncHandler(async (req, res) => {
    const body = victimSchema.parse(req.body);
    const { victim, recommendation } = await createVictim(ctx, body, req.user!, 'public_request');
    res.status(201).json({
      reference: victim.public_reference,
      caseRef: victim.case_ref,
      priority: victim.priority,
      recommendation,
      message: 'Request submitted. Save your reference ID to track it.',
    });
  }));

  r.get('/my-requests', signedIn, asyncHandler(async (req, res) => {
    const { rows } = await ctx.db.query(
      `select v.public_reference, v.case_ref, v.location_name, v.family_members, v.assistance_status, v.priority, v.medical_status, v.created_at, v.updated_at
         from victims v where v.submitted_by = $1 order by v.created_at desc`,
      [req.user!.id],
    );
    res.json({ requests: rows.map((r: any) => ({ ...r, statusText: STATUS_TEXT[r.assistance_status] })) });
  }));

  r.post('/reports', signedIn, asyncHandler(async (req, res) => {
    const body = z
      .object({
        title: z.string().trim().min(5, 'Describe what happened in at least 5 characters.').max(160),
        disaster_type: z.enum(DISASTER_TYPES),
        severity: z.enum(SEVERITIES).default('moderate'),
        description: optionalText(2000),
        region: optionalText(160),
        lat,
        lng,
        affected_people: z.coerce.number().int().min(0).max(1_000_000).default(0),
      })
      .parse(req.body);
    const d = await createDisaster(ctx, body, req.user!, 'public_report');
    res.status(201).json({ report: { code: d.code, status: d.status, message: 'Thank you. Authorities will verify this report before it appears on the public map.' } });
  }));

  r.get('/my-reports', signedIn, asyncHandler(async (req, res) => {
    const { rows } = await ctx.db.query(
      `select code, title, disaster_type, severity, status, region, created_at from disasters where reported_by = $1 and source = 'public_report' order by created_at desc`,
      [req.user!.id],
    );
    res.json({ reports: rows });
  }));

  return r;
}
