import { z } from 'zod';
import { badRequest } from './errors.js';

export const uuid = z.string().uuid('Invalid id.');
export const lat = z.coerce.number().min(-90, 'Latitude must be between -90 and 90.').max(90, 'Latitude must be between -90 and 90.');
export const lng = z.coerce.number().min(-180, 'Longitude must be between -180 and 180.').max(180, 'Longitude must be between -180 and 180.');
export const optionalUuid = z.union([uuid, z.literal(''), z.null()]).optional().transform((v) => (v ? v : null));
export const trimmed = (min = 1, max = 500) => z.string().trim().min(min).max(max);
export const optionalText = (max = 2000) =>
  z.union([z.string().trim().max(max), z.null()]).optional().transform((v) => (v ? v : null));
export const isoDate = z.union([z.string().datetime({ offset: true }), z.string().datetime(), z.literal(''), z.null()]).optional().transform((v) => (v ? v : null));

export const pagination = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

export function parseId(value: unknown, what = 'id'): string {
  const r = uuid.safeParse(value);
  if (!r.success) throw badRequest(`Invalid ${what}.`);
  return r.data;
}

/** Multipart forms send everything as strings; this turns "" into undefined and parses numbers. */
export const formNumber = z.preprocess((v) => (v === '' || v === undefined ? undefined : Number(v)), z.number().int().min(0));

/**
 * PATCH schema from an object schema: every field optional and defaults removed,
 * so omitted fields stay unchanged. (Zod 4's .partial() would still apply defaults.)
 */
export function patchOf<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  return z.object(
    Object.fromEntries(
      Object.entries(schema.shape).map(([k, v]) => [k, (v instanceof z.ZodDefault ? (v as z.ZodDefault<any>).unwrap() : (v as z.ZodTypeAny)).optional()]),
    ) as { [K in keyof T]: z.ZodOptional<z.ZodTypeAny> },
  );
}
