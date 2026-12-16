import { config } from 'dotenv';
import { resolve } from 'path';
import { v2 as cloudinary } from 'cloudinary';
import { PrismaClient } from '@prisma/client';

config({ path: resolve(__dirname, '../.env') });

const prisma = new PrismaClient();
const local = resolve(__dirname, '../../frontend/public/images/diagnostics');

const files: { slug: string; file: string }[] = [
  { slug: 'diagnostic-moteur', file: resolve(local, 'diagnostic-moteur.jpg') },
  { slug: 'diagnostic-general', file: resolve(local, 'diagnostic-general.jpg') },
  { slug: 'diagnostic-avant-achat', file: resolve(local, 'diagnostic-avant-achat.webp') },
  { slug: 'diagnostic-electronique', file: resolve(local, 'diagnostic-avant-achat.webp') },
  { slug: 'recherche-de-panne', file: resolve(local, 'diagnostic-general.jpg') },
];

async function main() {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });

  const urls: Record<string, string> = {};
  for (const item of files) {
    const res = await cloudinary.uploader.upload(item.file, {
      folder: 'bargnymeca/services',
      public_id: item.slug,
      overwrite: true,
      resource_type: 'image',
    });
    urls[item.slug] = res.secure_url;
    await prisma.diagnosticService.update({
      where: { slug: item.slug },
      data: { imageUrl: res.secure_url },
    });
    console.log(`${item.slug} ok`);
  }
  console.log(JSON.stringify(urls, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
