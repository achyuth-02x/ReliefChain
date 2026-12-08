import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requirePermission } from '../auth/auth.js';
import { asyncHandler, badRequest, conflict, notFound } from '../utils/errors.js';
import { imageUpload } from '../utils/storage.js';
import { optionalUuid, optionalText, parseId } from '../utils/validation.js';
import { codes } from '../services/codes.js';

export function assessmentRoutes(ctx: AppContext) {
  const r = Router();
  const upload = imageUpload(ctx.config.maxUploadBytes);

  r.get('/', requirePermission('viewAssessments'), asyncHandler(async (req, res) => {
    const q = z.object({ disaster_id: optionalUuid, review_status: z.enum(['pending_review', 'confirmed', 'corrected']).optional() }).parse(req.query);
    const params: unknown[] = [];
    const where: string[] = [];
    if (q.disaster_id) { params.push(q.disaster_id); where.push(`a.disaster_id = $${params.length}`); }
    if (q.review_status) { params.push(q.review_status); where.push(`a.review_status = $${params.length}`); }
    const { rows } = await ctx.db.query(
      `select a.*, d.title as disaster_title, u.full_name as created_by_name, rv.full_name as reviewed_by_name
         from damage_assessments a left join disasters d on d.id = a.disaster_id
         left join users u on u.id = a.created_by left join users rv on rv.id = a.reviewed_by
        ${where.length ? 'where ' + where.join(' and ') : ''} order by a.created_at desc limit 200`,
      params,
    );
    res.json({ assessments: rows });
  }));

  r.get('/ai-status', requirePermission('viewAssessments'), asyncHandler(async (_req, res) => {
    res.json(await ctx.ai.health());
  }));

  r.get('/:id', requirePermission('viewAssessments'), asyncHandler(async (req, res) => {
    const { rows } = await ctx.db.query(
      `select a.*, d.title as disaster_title, u.full_name as created_by_name, rv.full_name as reviewed_by_name
         from damage_assessments a left join disasters d on d.id = a.disaster_id
         left join users u on u.id = a.created_by left join users rv on rv.id = a.reviewed_by where a.id = $1`,
      [parseId(req.params.id)],
    );
    if (!rows[0]) throw notFound('Assessment');
    res.json({ assessment: rows[0] });
  }));

  r.post('/', requirePermission('createAssessment'), upload.single('image'), asyncHandler(async (req, res) => {
    if (!req.file) throw badRequest('Choose an image to analyse.');
    const body = z
      .object({
        image_type: z.enum(['satellite', 'drone', 'ground']),
        disaster_id: optionalUuid,
        lat: z.preprocess((v) => (v === '' || v == null ? null : Number(v)), z.number().min(-90).max(90).nullable()),
        lng: z.preprocess((v) => (v === '' || v == null ? null : Number(v)), z.number().min(-180).max(180).nullable()),
      })
      .parse(req.body);

    const stored = await ctx.files.saveImage('assessments', req.file.buffer); // validates real image bytes
    const result = await ctx.ai.analyze(req.file, body.image_type);
    let overlayPath: string | null = null;
    if (result.overlay_png_base64) {
      overlayPath = (await ctx.files.saveImage('overlays', Buffer.from(result.overlay_png_base64, 'base64'))).relativePath;
    }
    const { rows } = await ctx.db.query<any>(
      `insert into damage_assessments (code, disaster_id, image_type, image_path, image_sha256, overlay_path, analysis_mode, model_name,
          predicted_severity, confidence, damaged_area_pct, flood_area_pct, fire_area_pct, labels, findings, report, lat, lng, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) returning *`,
      [codes.assessment(), body.disaster_id, body.image_type, stored.relativePath, stored.sha256, overlayPath, result.mode, result.model_name,
        result.predicted_severity, result.confidence, result.damaged_area_pct, result.flood_area_pct, result.fire_area_pct,
        JSON.stringify(result.labels), JSON.stringify(result.findings), `${result.report}\n\n${result.disclaimer}`, body.lat, body.lng, req.user!.id],
    );
    const a = rows[0];
    if (['severe', 'destroyed'].includes(a.predicted_severity)) {
      await ctx.notify.create({
        type: 'assessment',
        severity: 'warning',
        title: `${result.mode === 'model' ? 'AI' : 'Heuristic'} assessment flags ${a.predicted_severity} damage (${a.code})`,
        message: 'Pending human review by the Disaster Management Authority.',
        entityType: 'assessment',
        entityId: a.id,
        targetRoles: ['admin', 'authority'],
      });
    }
    ctx.realtime.change('assessment', 'created', a.id);
    res.status(201).json({ assessment: a, disclaimer: result.disclaimer, isTrainedModel: result.is_trained_model });
  }));

  r.post('/:id/review', requirePermission('reviewAssessment'), asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = z
      .object({
        decision: z.enum(['confirm', 'correct']),
        corrected_severity: z.enum(['none', 'minor', 'moderate', 'severe', 'destroyed']).optional(),
        review_notes: optionalText(2000),
      })
      .refine((b) => b.decision === 'confirm' || !!b.corrected_severity, { message: 'Choose the corrected severity.', path: ['corrected_severity'] })
      .parse(req.body);
    const cur = (await ctx.db.query<any>('select review_status from damage_assessments where id = $1', [id])).rows[0];
    if (!cur) throw notFound('Assessment');
    if (cur.review_status !== 'pending_review' && body.decision === 'confirm') throw conflict('This assessment has already been reviewed.');
    const { rows } = await ctx.db.query(
      `update damage_assessments set review_status = $2, corrected_severity = $3, review_notes = $4, reviewed_by = $5, reviewed_at = now()
        where id = $1 returning *`,
      [id, body.decision === 'confirm' ? 'confirmed' : 'corrected', body.decision === 'correct' ? body.corrected_severity : null, body.review_notes, req.user!.id],
    );
    ctx.realtime.change('assessment', 'updated', id);
    const full = await ctx.db.query(
      `select a.*, d.title as disaster_title, u.full_name as created_by_name, rv.full_name as reviewed_by_name
         from damage_assessments a left join disasters d on d.id = a.disaster_id
         left join users u on u.id = a.created_by left join users rv on rv.id = a.reviewed_by where a.id = $1`,
      [id],
    );
    res.json({ assessment: full.rows[0] ?? rows[0] });
  }));

  return r;
}
