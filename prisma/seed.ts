import {
  DiagnosticianStatus,
  InterventionType,
  PrismaClient,
  UserRole,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { seedCatalog } from './seed-catalog';

const prisma = new PrismaClient();

async function main() {
  const password = await bcrypt.hash('Demo1234!', 12);

  const admin = await prisma.user.upsert({
    where: { email: 'admin@bargnymeca.sn' },
    update: {
      phone: '+221781541444',
      passwordHash: password,
      role: UserRole.ADMIN,
      isActive: true,
    },
    create: {
      firstName: 'Dethie',
      lastName: 'Diouf',
      email: 'admin@bargnymeca.sn',
      phone: '+221781541444',
      passwordHash: password,
      role: UserRole.ADMIN,
    },
  });

  const diagUser = await prisma.user.upsert({
    where: { email: 'diagnostiqueur@bargnymeca.sn' },
    update: {},
    create: {
      firstName: 'Mamadou',
      lastName: 'Diagne',
      email: 'diagnostiqueur@bargnymeca.sn',
      phone: '+221770000002',
      passwordHash: password,
      role: UserRole.DIAGNOSTICIAN,
      diagnostician: {
        create: {
          biography: 'Diagnostiqueur automobile, 8 ans d’expérience sur Bargny et Rufisque.',
          experienceYears: 8,
          skills: ['OBD', 'Moteur', 'Électronique', 'Avant-achat'],
          isAvailable: true,
          status: DiagnosticianStatus.ACTIVE,
        },
      },
    },
    include: { diagnostician: true },
  });

  await prisma.user.upsert({
    where: { email: 'client@bargnymeca.sn' },
    update: {},
    create: {
      firstName: 'Fatou',
      lastName: 'Sarr',
      email: 'client@bargnymeca.sn',
      phone: '+221770000003',
      passwordHash: password,
      role: UserRole.CUSTOMER,
      customerProfile: {
        create: {
          city: 'Bargny',
          neighborhood: 'Cité Fadia',
          address: 'Villa 12, route de Rufisque',
        },
      },
    },
  });

  const zones = await Promise.all(
    [
      { name: 'Bargny', code: 'BARGNY', extraFee: 0, description: 'Zone de proximité, intervention rapide.' },
      { name: 'Rufisque', code: 'RUFISQUE', extraFee: 0, description: 'Couverture complète de Rufisque.' },
      { name: 'Diamniadio', code: 'DIAMNIADIO', extraFee: 0, description: 'Zone urbaine et industrielle.' },
      { name: 'Sébikotane', code: 'SEBIKOTANE', extraFee: 0, description: 'Interventions sur rendez-vous.' },
    ].map((z) =>
      prisma.zone.upsert({
        where: { code: z.code },
        update: z,
        create: z,
      }),
    ),
  );

  const bargny = zones.find((z) => z.code === 'BARGNY')!;

  const garage = await prisma.garage.upsert({
    where: { id: '11111111-1111-1111-1111-111111111111' },
    update: {},
    create: {
      id: '11111111-1111-1111-1111-111111111111',
      name: 'Garage BARGNY MECA',
      address: 'Route nationale, Bargny',
      zoneId: bargny.id,
      phone: '+221338000000',
      isActive: true,
    },
  });

  const diagnostician =
    diagUser.diagnostician ??
    (await prisma.diagnostician.findUnique({ where: { userId: diagUser.id } }));
  if (diagnostician) {
    await prisma.diagnosticianGarage.upsert({
      where: {
        diagnosticianId_garageId: {
          diagnosticianId: diagnostician.id,
          garageId: garage.id,
        },
      },
      update: {},
      create: { diagnosticianId: diagnostician.id, garageId: garage.id },
    });
  }

  const services = [
    {
      name: 'Diagnostic électronique',
      slug: 'diagnostic-electronique',
      description: 'Lecture des codes défaut, analyse calculateur et capteurs.',
      durationMinutes: 60,
      imageUrl: 'https://res.cloudinary.com/dxleke2ws/image/upload/bargnymeca/services/diagnostic-electronique.jpg',
    },
    {
      name: 'Diagnostic moteur',
      slug: 'diagnostic-moteur',
      description: 'Contrôle allumage, injection, compression et performances.',
      durationMinutes: 75,
      imageUrl: 'https://res.cloudinary.com/dxleke2ws/image/upload/bargnymeca/services/diagnostic-moteur.jpg',
    },
    {
      name: 'Diagnostic général',
      slug: 'diagnostic-general',
      description: 'Contrôle complet : moteur, électronique, freinage et sécurité.',
      durationMinutes: 90,
      imageUrl: 'https://res.cloudinary.com/dxleke2ws/image/upload/bargnymeca/services/diagnostic-general.jpg',
    },
    {
      name: 'Diagnostic avant achat',
      slug: 'diagnostic-avant-achat',
      description: 'Inspection indépendante avant l’achat d’un véhicule d’occasion.',
      durationMinutes: 90,
      imageUrl: 'https://res.cloudinary.com/dxleke2ws/image/upload/bargnymeca/services/diagnostic-avant-achat.jpg',
    },
    {
      name: 'Recherche de panne',
      slug: 'recherche-de-panne',
      description: 'Investigation ciblée à partir des symptômes décrits.',
      durationMinutes: 60,
      imageUrl: 'https://res.cloudinary.com/dxleke2ws/image/upload/bargnymeca/services/recherche-de-panne.jpg',
    },
  ];

  const createdServices = [];
  for (const s of services) {
    createdServices.push(
      await prisma.diagnosticService.upsert({
        where: { slug: s.slug },
        update: s,
        create: s,
      }),
    );
  }

  const priceGrid: Record<string, Record<string, number>> = {
    'diagnostic-electronique': { BARGNY: 5000, RUFISQUE: 8000, DIAMNIADIO: 7000, SEBIKOTANE: 10000 },
    'diagnostic-moteur': { BARGNY: 7000, RUFISQUE: 10000, DIAMNIADIO: 9000, SEBIKOTANE: 12000 },
    'diagnostic-general': { BARGNY: 10000, RUFISQUE: 13000, DIAMNIADIO: 12000, SEBIKOTANE: 15000 },
    'diagnostic-avant-achat': { BARGNY: 15000, RUFISQUE: 18000, DIAMNIADIO: 17000, SEBIKOTANE: 20000 },
    'recherche-de-panne': { BARGNY: 8000, RUFISQUE: 11000, DIAMNIADIO: 10000, SEBIKOTANE: 13000 },
  };

  for (const service of createdServices) {
    for (const zone of zones) {
      const base = priceGrid[service.slug][zone.code];
      for (const interventionType of [InterventionType.HOME, InterventionType.GARAGE]) {
        const price = interventionType === InterventionType.HOME ? base : Math.max(3000, base - 2000);
        const existing = await prisma.zonePrice.findFirst({
          where: { zoneId: zone.id, serviceId: service.id, interventionType },
        });
        if (!existing) {
          await prisma.zonePrice.create({
            data: { zoneId: zone.id, serviceId: service.id, interventionType, price, isActive: true },
          });
        }
      }
    }
  }

  if (diagnostician) {
    await prisma.availabilityRule.deleteMany({ where: { diagnosticianId: diagnostician.id } });
    const week = [1, 2, 3, 4, 5].map((dayOfWeek) => ({
      diagnosticianId: diagnostician.id,
      dayOfWeek,
      startTime: '09:00',
      endTime: '17:00',
      durationMinutes: 60,
      breakMinutes: 15,
    }));
    week.push({
      diagnosticianId: diagnostician.id,
      dayOfWeek: 6,
      startTime: '09:00',
      endTime: '13:00',
      durationMinutes: 60,
      breakMinutes: 15,
    });
    await prisma.availabilityRule.createMany({ data: week });

    await prisma.timeSlot.deleteMany({
      where: { diagnosticianId: diagnostician.id, status: 'AVAILABLE' },
    });
    const now = new Date();
    for (let i = 0; i < 14; i++) {
      const day = new Date(now);
      day.setDate(now.getDate() + i);
      day.setHours(0, 0, 0, 0);
      const dow = day.getDay();
      const rule = week.find((r) => r.dayOfWeek === dow);
      if (!rule) continue;
      const [sh, sm] = rule.startTime.split(':').map(Number);
      const [eh, em] = rule.endTime.split(':').map(Number);
      let cursor = new Date(day);
      cursor.setHours(sh, sm, 0, 0);
      const end = new Date(day);
      end.setHours(eh, em, 0, 0);
      while (cursor.getTime() + 60 * 60000 <= end.getTime()) {
        const startAt = new Date(cursor);
        const endAt = new Date(cursor.getTime() + 60 * 60000);
        if (startAt > now) {
          await prisma.timeSlot.create({
            data: {
              diagnosticianId: diagnostician.id,
              garageId: garage.id,
              startAt,
              endAt,
              status: 'AVAILABLE',
            },
          });
        }
        cursor = new Date(endAt.getTime() + 15 * 60000);
      }
    }
  }

  await seedCatalog(prisma);

  console.log('Seed OK');
  console.log('Admin: 781541444 / Demo1234!');
  console.log('Diagnostiqueur: 770000002 / Demo1234!');
  console.log('Client: 770000003 / Demo1234!');
  console.log(`Admin id (ref): ${admin.id}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
