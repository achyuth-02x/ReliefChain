import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { badRequest, notFound } from './errors.js';

export type UploadKind = 'assessments' | 'proofs' | 'overlays';

const SIGNATURES: { mime: string; ext: string; test: (b: Buffer) => boolean }[] = [
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/webp', ext: 'webp', test: (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' },
];

/** Detects the real image type from its bytes (the client-supplied MIME type is not trusted). */
export function detectImage(buffer: Buffer) {
  return SIGNATURES.find((s) => s.test(buffer)) ?? null;
}

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export function imageUpload(maxBytes: number) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (/^image\/(jpeg|png|webp)$/.test(file.mimetype)) cb(null, true);
      else cb(badRequest('Only JPEG, PNG or WebP images are accepted.'));
    },
  });
}

export class FileStore {
  constructor(private root: string) {
    for (const kind of ['assessments', 'proofs', 'overlays']) mkdirSync(path.join(root, kind), { recursive: true });
  }

  async saveImage(kind: UploadKind, buffer: Buffer) {
    const type = detectImage(buffer);
    if (!type) throw badRequest('The file is not a valid JPEG, PNG or WebP image.');
    const name = `${randomUUID()}.${type.ext}`;
    await writeFile(path.join(this.root, kind, name), buffer);
    return { relativePath: `${kind}/${name}`, sha256: sha256(buffer), mime: type.mime };
  }

  /** Reads a stored file; rejects path traversal. */
  async read(relativePath: string) {
    const normalised = path.normalize(relativePath).replace(/^([/\\])+/, '');
    if (normalised.includes('..') || !/^(assessments|proofs|overlays)[/\\][\w-]+\.(jpg|png|webp)$/.test(normalised)) throw notFound('File');
    const full = path.join(this.root, normalised);
    if (!existsSync(full)) throw notFound('File');
    const buffer = await readFile(full);
    return { buffer, mime: detectImage(buffer)?.mime ?? 'application/octet-stream' };
  }
}
