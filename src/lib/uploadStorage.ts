import 'dotenv/config';
import path from 'path';

export const uploadRoot = path.resolve(
  process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads')
);

export const evidenceUploadDir = path.join(uploadRoot, 'evidence');
