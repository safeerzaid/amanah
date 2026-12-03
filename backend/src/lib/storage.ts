import 'server-only';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { env } from './env';

// Product and site photos live in Cloudinary. Uploads go through the Node SDK;
// what we store in the database is the delivery URL plus the public_id, so a
// photo can be removed from Cloudinary when its row is deleted.
//
// Delivery URLs carry f_auto,q_auto and a 2000px limit, so Cloudinary picks
// WebP/AVIF per browser and shrinks oversized originals. That is the main
// reason we are on Cloudinary rather than plain object storage.

const ALLOWED_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
};
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** Longest edge we serve. Bigger originals are scaled down; smaller ones are left alone. */
const MAX_EDGE = 2000;

const CONFIG_KEYS = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'] as const;

let configured = false;

function configure() {
  const cloudName = env('CLOUDINARY_CLOUD_NAME');
  const apiKey = env('CLOUDINARY_API_KEY');
  const apiSecret = env('CLOUDINARY_API_SECRET');
  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error(`Photo storage is not configured. Set ${CONFIG_KEYS.join(', ')}.`);
  }
  if (!configured) {
    cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret, secure: true });
    configured = true;
  }
  return cloudinary;
}

/** Rejects anything that is not one of our image types, or is too large. */
async function readImage(file: File) {
  if (!ALLOWED_TYPES[file.type]) throw new Error('Upload a JPEG, PNG, WebP or AVIF image.');
  if (file.size > MAX_IMAGE_BYTES) throw new Error('Images must be 8 MB or smaller.');
  return Buffer.from(await file.arrayBuffer());
}

/** Uploads a buffer under an exact public_id (no extension — Cloudinary adds its own). */
function uploadBuffer(publicId: string, body: Buffer): Promise<UploadApiResponse> {
  const api = configure();
  return new Promise((resolve, reject) => {
    const stream = api.uploader.upload_stream(
      { public_id: publicId, resource_type: 'image', overwrite: false, invalidate: true },
      (err, result) => {
        if (err) return reject(err instanceof Error ? err : new Error(String(err)));
        if (!result) return reject(new Error('Cloudinary returned no result.'));
        resolve(result);
      },
    );
    stream.end(body);
  });
}

/** The URL we hand to the storefront: auto format, auto quality, capped at MAX_EDGE. */
function deliveryUrl(result: UploadApiResponse) {
  return cloudinary.url(result.public_id, {
    secure: true,
    version: result.version,
    transformation: [{ width: MAX_EDGE, crop: 'limit' }, { fetch_format: 'auto', quality: 'auto' }],
  });
}

export async function uploadProductImage(productId: string, file: File) {
  const body = await readImage(file);
  const result = await uploadBuffer(`amanah/products/${productId}/${randomUUID()}`, body);
  return { key: result.public_id, url: deliveryUrl(result) };
}

export async function deleteStoredObject(key: string) {
  const api = configure();
  await api.uploader.destroy(key, { resource_type: 'image', invalidate: true });
}

/** True when all three Cloudinary settings are present. */
export const storageConfigured = () => CONFIG_KEYS.every((n) => env(n));

/**
 * Saves a site-content photo (Contents page). Uses Cloudinary when it is
 * configured; otherwise the file goes to backend/uploads/ and is served by the
 * /uploads route, which is enough for local use. (On a server, mount that
 * folder as a persistent volume, or set up Cloudinary.) `origin` is this
 * backend's public origin, used to build an absolute URL the storefront can load.
 */
export async function uploadContentImage(file: File, origin: string) {
  const body = await readImage(file);

  if (storageConfigured()) {
    const result = await uploadBuffer(`amanah/content/${randomUUID()}`, body);
    return deliveryUrl(result);
  }

  const name = `${randomUUID()}.${ALLOWED_TYPES[file.type]}`;
  const { mkdir, writeFile } = await import('node:fs/promises');
  const dir = path.join(UPLOAD_DIR, 'content');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, name), body);
  return `${origin.replace(/\/$/, '')}/uploads/content/${name}`;
}

/** Local folder for uploads when Cloudinary is not configured. */
export const UPLOAD_DIR = path.join(process.cwd(), 'uploads');
