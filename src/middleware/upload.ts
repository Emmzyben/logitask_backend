import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { randomUUID } from 'crypto';
import { evidenceUploadDir } from '../lib/uploadStorage';

if (!fs.existsSync(evidenceUploadDir)) {
  fs.mkdirSync(evidenceUploadDir, { recursive: true });
}

export const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'application/pdf',
]);

const ALLOWED_MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'application/pdf': '.pdf',
};

export const EXTERNAL_UPLOAD_URL =
  process.env.EXTERNAL_UPLOAD_URL ||
  'https://crystalsbusinesssolution.com/file_upload_api/upload.php';

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, evidenceUploadDir);
  },
  filename: (_req, file, cb) => {
    const ext = ALLOWED_MIME_EXTENSIONS[file.mimetype] || path.extname(file.originalname) || '.bin';
    cb(null, `${randomUUID()}${ext}`);
  },
});

export const uploadEvidence = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB per file
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_UPLOAD_MIME_TYPES.has(file.mimetype)) {
      cb(Object.assign(new Error('Only JPEG, PNG, and PDF files are allowed'), { status: 415 }));
      return;
    }
    cb(null, true);
  },
});

export const uploadProfileImage = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype !== 'image/jpeg' && file.mimetype !== 'image/png') {
      cb(Object.assign(new Error('Profile images must be JPEG or PNG files'), { status: 415 }));
      return;
    }
    cb(null, true);
  },
});

async function hasValidSignature(file: Express.Multer.File): Promise<boolean> {
  const handle = await fs.promises.open(file.path, 'r');
  try {
    const buffer = Buffer.alloc(file.mimetype === 'application/pdf' ? 1024 : 8);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const signature = buffer.subarray(0, bytesRead);

    if (file.mimetype === 'image/jpeg') {
      return signature.length >= 3 &&
        signature[0] === 0xff &&
        signature[1] === 0xd8 &&
        signature[2] === 0xff;
    }
    if (file.mimetype === 'image/png') {
      return signature.subarray(0, 8).equals(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      );
    }
    return signature.includes(Buffer.from('%PDF-'));
  } finally {
    await handle.close();
  }
}

export interface ExternalUploadResult {
  url: string;
  filename: string;
}

export async function uploadEvidenceExternally(
  files: Express.Multer.File[]
): Promise<ExternalUploadResult[]> {
  const validFiles = await Promise.all(files.map(hasValidSignature));
  if (validFiles.some((valid) => !valid)) {
    const error = Object.assign(
      new Error('Uploaded file content does not match an allowed file type'),
      { status: 415 }
    );
    throw error;
  }

  const uploadedFiles: ExternalUploadResult[] = [];
  for (const file of files) {
    const formData = new FormData();
    const contents = await fs.promises.readFile(file.path);
    formData.append('file', new Blob([contents], { type: file.mimetype }), file.originalname);

    let response: Response;
    try {
      response = await fetch(EXTERNAL_UPLOAD_URL, {
        method: 'POST',
        body: formData,
        signal: AbortSignal.timeout(30000),
      });
    } catch (cause) {
      throw Object.assign(new Error('External file upload service could not be reached'), {
        status: 502,
        code: 'EXTERNAL_UPLOAD_UNAVAILABLE',
        cause,
      });
    }

    let result: any;
    try {
      result = JSON.parse(await response.text());
    } catch {
      throw Object.assign(new Error('External file upload service returned an invalid response'), {
        status: 502,
        code: 'EXTERNAL_UPLOAD_INVALID_RESPONSE',
      });
    }

    if (!response.ok || result?.status !== 'success') {
      const message = typeof result?.message === 'string'
        ? result.message.replace(/[\r\n\t]+/g, ' ').slice(0, 200)
        : 'File upload failed';
      throw Object.assign(new Error(message), {
        status: 502,
        code: 'EXTERNAL_UPLOAD_REJECTED',
      });
    }

    let url: URL;
    try {
      url = new URL(result?.data?.url);
    } catch {
      throw Object.assign(new Error('External file upload service returned an invalid file URL'), {
        status: 502,
        code: 'EXTERNAL_UPLOAD_INVALID_URL',
      });
    }

    if (url.protocol !== 'https:' || url.username || url.password) {
      throw Object.assign(new Error('External file upload service returned an invalid file URL'), {
        status: 502,
        code: 'EXTERNAL_UPLOAD_INVALID_URL',
      });
    }

    uploadedFiles.push({
      url: url.toString(),
      filename: url.pathname.split('/').pop() || 'upload',
    });
  }

  return uploadedFiles;
}

export async function cleanupUploadedEvidence(files: Express.Multer.File[]): Promise<void> {
  await Promise.all(files.map(async (file) => {
    try {
      await fs.promises.unlink(file.path);
    } catch (error: any) {
      if (error.code !== 'ENOENT') {
        console.error('Upload cleanup error:', error.message);
      }
    }
  }));
}
