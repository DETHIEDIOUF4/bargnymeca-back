import { BadRequestException } from '@nestjs/common';
import { extname, join } from 'path';
import { v2 as cloudinary } from 'cloudinary';
import { memoryStorage } from 'multer';

export const UPLOAD_DIR = join(process.cwd(), 'uploads');

const allowed = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

export const imageUpload = {
  storage: memoryStorage(),
  limits: { fileSize: 6 * 1024 * 1024 },
  fileFilter: (
    _req: unknown,
    file: { originalname: string; mimetype: string },
    cb: (e: Error | null, ok: boolean) => void,
  ) => {
    const ext = extname(file.originalname || '').toLowerCase();
    if (allowed.has(ext) || file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Fichier image requis (jpg, png, webp)'), false);
  },
};

function configured() {
  if (process.env.CLOUDINARY_URL) return true;
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET,
  );
}

function ensureCloudinary() {
  if (!configured()) {
    throw new BadRequestException(
      'Cloudinary n’est pas configuré. Ajoutez CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY et CLOUDINARY_API_SECRET dans backend/.env',
    );
  }
  if (process.env.CLOUDINARY_URL) {
    cloudinary.config({ secure: true });
    return;
  }
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

export async function uploadToCloudinary(file?: {
  buffer?: Buffer;
  originalname?: string;
  mimetype?: string;
}): Promise<string> {
  if (!file?.buffer?.length) {
    throw new BadRequestException('Fichier image requis');
  }
  ensureCloudinary();
  const folder = process.env.CLOUDINARY_FOLDER || 'bargnymeca/products';
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: 'image',
        overwrite: false,
      },
      (err, result) => {
        if (err || !result?.secure_url) {
          reject(new BadRequestException(err?.message || 'Échec upload Cloudinary'));
          return;
        }
        resolve(result.secure_url);
      },
    );
    stream.end(file.buffer);
  });
}
