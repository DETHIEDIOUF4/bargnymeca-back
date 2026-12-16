import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AppointmentStatus,
  InterventionType,
  SlotStatus,
  UserRole,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { AuditService } from '../common/audit.service';
import { paginate, paginationOf, PaginationDto } from '../common/dto/pagination.dto';
import { normalizePhone } from '../common/utils/phone';
import { makeReference } from '../common/utils/references';
import { CatalogService } from '../catalog/catalog.service';
import { catalogCache } from '../common/memory-cache';
import { PrismaService } from '../prisma/prisma.service';
import { AvailabilityService } from '../availability/availability.service';
import { NotificationsService } from '../notifications/notifications.service';
import { WAVE_PAYMENT_LINK } from '../common/wave';

const HOLD_MS = 30 * 60 * 1000;

const appointmentInclude = {
  service: true,
  zone: true,
  garage: true,
  vehicle: true,
  timeSlot: true,
  payment: true,
  report: true,
  diagnostician: { include: { user: { select: { firstName: true, lastName: true, phone: true } } } },
  customer: { include: { user: { select: { firstName: true, lastName: true, phone: true, email: true } } } },
} as const;

@Injectable()
export class AppointmentsService {
  constructor(
    private prisma: PrismaService,
    private catalog: CatalogService,
    private availability: AvailabilityService,
    private audit: AuditService,
    private notifications: NotificationsService,
  ) {}

  private async customerOf(userId: string) {
    const p = await this.prisma.customerProfile.findUnique({ where: { userId } });
    if (!p) throw new ForbiddenException('Profil client requis');
    return p;
  }

  private async guestCustomer(deviceId: string, phone: string, name: string) {
    const phoneN = normalizePhone(phone);
    const email = `g.${deviceId.replace(/-/g, '').slice(0, 24)}@guest.bargnymeca.sn`;
    const byDevice = await this.prisma.user.findUnique({
      where: { email },
      include: { customerProfile: true },
    });
    const ensureProfile = async (user: { id: string; customerProfile: { id: string } | null }) => {
      if (user.customerProfile) return user.customerProfile;
      return this.prisma.customerProfile.create({ data: { userId: user.id } });
    };
    if (byDevice) return ensureProfile(byDevice);
    const byPhone = await this.prisma.user.findFirst({
      where: { OR: [{ phone: phoneN }, { phone: { endsWith: phoneN.replace(/\D/g, '').slice(-9) } }] },
      include: { customerProfile: true },
    });
    if (byPhone) return ensureProfile(byPhone);
    const [firstName, ...rest] = name.trim().split(/\s+/);
    try {
      const user = await this.prisma.user.create({
        data: {
          firstName: firstName || 'Client',
          lastName: rest.join(' ') || 'Invité',
          email,
          phone: phoneN,
          passwordHash: await bcrypt.hash(randomBytes(24).toString('hex'), 10),
          role: UserRole.CUSTOMER,
          customerProfile: { create: {} },
        },
        include: { customerProfile: true },
      });
      return user.customerProfile!;
    } catch (e: any) {
      if (e?.code === 'P2002') {
        const existing = await this.prisma.user.findFirst({
          where: { OR: [{ email }, { phone: phoneN }] },
          include: { customerProfile: true },
        });
        if (existing) return ensureProfile(existing);
      }
      throw e;
    }
  }

  assertDevice(appt: { guestDeviceId: string | null }, deviceId: string) {
    if (!deviceId || appt.guestDeviceId !== deviceId) {
      throw new ForbiddenException('Rendez-vous introuvable sur cet appareil');
    }
  }

  async create(
    userId: string | null,
    dto: {
      serviceId: string;
      zoneId: string;
      interventionType: InterventionType;
      timeSlotId: string;
      vehicleId?: string;
      vehicle?: {
        brand: string;
        model: string;
        year: number;
        engine?: string;
        registration?: string;
        mileage?: number;
      };
      garageId?: string;
      interventionAddress?: string;
      city?: string;
      neighborhood?: string;
      contactPhone?: string;
      notes?: string;
      problemDescription: string;
      deviceId?: string;
      guestName?: string;
    },
  ) {
    await this.availability.releaseExpiredHolds();
    if (!userId && (!dto.deviceId || !dto.contactPhone)) {
      throw new BadRequestException('Téléphone et appareil requis');
    }
    const customer = userId
      ? await this.customerOf(userId)
      : await this.guestCustomer(dto.deviceId!, dto.contactPhone!, dto.guestName || 'Client');
    const quote = await this.catalog.quotePrice({
      serviceId: dto.serviceId,
      zoneId: dto.zoneId,
      interventionType: dto.interventionType,
    });

    const createdId = await this.prisma.$transaction(async (tx) => {
      const slot = await tx.timeSlot.findUnique({
        where: { id: dto.timeSlotId },
      });
      if (!slot || slot.status !== SlotStatus.AVAILABLE || slot.startAt <= new Date()) {
        throw new BadRequestException('Ce créneau n’est plus disponible');
      }
      const overlap = await tx.timeSlot.findFirst({
        where: {
          diagnosticianId: slot.diagnosticianId,
          id: { not: slot.id },
          status: { in: [SlotStatus.HELD, SlotStatus.BOOKED] },
          startAt: { lt: slot.endAt },
          endAt: { gt: slot.startAt },
        },
      });
      if (overlap) throw new BadRequestException('Chevauchement d’horaire');

      let vehicleId = dto.vehicleId;
      if (!vehicleId && dto.vehicle) {
        const vehicle = await tx.vehicle.create({
          data: { ...dto.vehicle, customerId: customer.id },
        });
        vehicleId = vehicle.id;
      }
      if (!vehicleId) throw new BadRequestException('Véhicule requis');

      await tx.timeSlot.update({
        where: { id: slot.id },
        data: {
          status: SlotStatus.HELD,
          bookingExpiresAt: new Date(Date.now() + HOLD_MS),
        },
      });

      const appointment = await tx.appointment.create({
        data: {
          reference: makeReference('RDV'),
          customerId: customer.id,
          diagnosticianId: slot.diagnosticianId,
          vehicleId,
          serviceId: dto.serviceId,
          zoneId: dto.zoneId,
          garageId: dto.garageId ?? slot.garageId,
          timeSlotId: slot.id,
          interventionType: dto.interventionType,
          interventionAddress: dto.interventionAddress,
          city: dto.city,
          neighborhood: dto.neighborhood,
          contactPhone: dto.contactPhone,
          guestDeviceId: dto.deviceId,
          guestName: dto.guestName,
          notes: dto.notes,
          price: quote.price,
          paymentStatus: 'UNPAID',
          status: AppointmentStatus.PENDING_PAYMENT,
          problemDescription: dto.problemDescription,
        },
      });

      const payment = await tx.payment.create({
        data: {
          reference: makeReference('PAY'),
          appointmentId: appointment.id,
          amount: quote.price,
          currency: 'XOF',
            provider: 'WAVE',
          paymentLink: WAVE_PAYMENT_LINK,
          status: 'PENDING',
        },
      });

      return appointment.id;
    }, { timeout: 20000 });

    return this.prisma.appointment.findUnique({
      where: { id: createdId },
      include: appointmentInclude,
    });
  }

  async byDevice(deviceId: string) {
    return this.prisma.appointment.findMany({
      where: { guestDeviceId: deviceId },
      include: appointmentInclude,
      orderBy: { createdAt: 'desc' },
    });
  }

  async getByDevice(id: string, deviceId: string) {
    const appt = await this.prisma.appointment.findFirst({
      where: { OR: [{ id }, { reference: id }] },
      include: appointmentInclude,
    });
    if (!appt) throw new NotFoundException('Rendez-vous introuvable');
    this.assertDevice(appt, deviceId);
    return appt;
  }

  async cancelByDevice(id: string, deviceId: string, requestRefund = false) {
    const appt = await this.getByDevice(id, deviceId);
    return this.applyCancel(appt, requestRefund);
  }

  private async applyCancel(
    appt: Awaited<ReturnType<AppointmentsService['getByDevice']>>,
    requestRefund: boolean,
  ) {
    if (['COMPLETED', 'CANCELLED', 'IN_PROGRESS'].includes(appt.status)) {
      throw new BadRequestException('Annulation impossible');
    }
    const paid = appt.payment && ['DECLARED', 'VERIFIED'].includes(appt.payment.status);
    return this.prisma.$transaction(async (tx) => {
      await tx.timeSlot.update({
        where: { id: appt.timeSlotId },
        data: { status: SlotStatus.AVAILABLE, bookingExpiresAt: null },
      });
      if (requestRefund && paid) {
        await tx.payment.update({
          where: { id: appt.payment!.id },
          data: { status: 'REFUND_PENDING' },
        });
      }
      return tx.appointment.update({
        where: { id: appt.id },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
        include: appointmentInclude,
      });
    });
  }

  async reschedule(userId: string, id: string, timeSlotId: string) {
    const appt = await this.getOne(userId, id, UserRole.CUSTOMER);
    return this.applyReschedule(appt, timeSlotId);
  }

  async rescheduleByDevice(id: string, deviceId: string, timeSlotId: string) {
    const appt = await this.getByDevice(id, deviceId);
    return this.applyReschedule(appt, timeSlotId);
  }

  private async applyReschedule(
    appt: Awaited<ReturnType<AppointmentsService['getByDevice']>>,
    timeSlotId: string,
  ) {
    if (['COMPLETED', 'CANCELLED', 'IN_PROGRESS'].includes(appt.status)) {
      throw new BadRequestException('Modification impossible');
    }
    await this.availability.releaseExpiredHolds();
    return this.prisma.$transaction(async (tx) => {
      const slot = await tx.timeSlot.findUnique({ where: { id: timeSlotId } });
      if (!slot || slot.status !== SlotStatus.AVAILABLE || slot.startAt <= new Date()) {
        throw new BadRequestException('Ce créneau n’est plus disponible');
      }
      await tx.timeSlot.update({
        where: { id: appt.timeSlotId },
        data: { status: SlotStatus.AVAILABLE, bookingExpiresAt: null },
      });
      const booked = appt.status === AppointmentStatus.CONFIRMED;
      await tx.timeSlot.update({
        where: { id: slot.id },
        data: {
          status: booked ? SlotStatus.BOOKED : SlotStatus.HELD,
          bookingExpiresAt: booked ? null : new Date(Date.now() + HOLD_MS),
        },
      });
      return tx.appointment.update({
        where: { id: appt.id },
        data: {
          timeSlotId: slot.id,
          diagnosticianId: slot.diagnosticianId,
          garageId: appt.garageId ?? slot.garageId,
          status: booked ? AppointmentStatus.CONFIRMED : appt.status,
        },
        include: appointmentInclude,
      });
    });
  }

  async mine(userId: string) {
    const customer = await this.customerOf(userId);
    return this.prisma.appointment.findMany({
      where: { customerId: customer.id },
      include: appointmentInclude,
      orderBy: { createdAt: 'desc' },
    });
  }

  async getOne(userId: string, id: string, role: UserRole) {
    const appt = await this.prisma.appointment.findFirst({
      where: { OR: [{ id }, { reference: id }] },
      include: appointmentInclude,
    });
    if (!appt) throw new NotFoundException('Rendez-vous introuvable');
    if (role === UserRole.CUSTOMER) {
      const customer = await this.customerOf(userId);
      if (appt.customerId !== customer.id) throw new ForbiddenException();
    }
    if (role === UserRole.DIAGNOSTICIAN) {
      const d = await this.prisma.diagnostician.findUnique({ where: { userId } });
      if (!d || appt.diagnosticianId !== d.id) throw new ForbiddenException();
    }
    return appt;
  }

  async cancel(userId: string, id: string, role: UserRole, requestRefund = false) {
    const appt = await this.getOne(userId, id, role);
    if (role === UserRole.CUSTOMER && appt.status === AppointmentStatus.IN_PROGRESS) {
      throw new BadRequestException('Intervention déjà en cours');
    }
    const updated = await this.applyCancel(appt, requestRefund);
    await this.audit.log({
      userId,
      action: 'APPOINTMENT_CANCEL',
      entityType: 'Appointment',
      entityId: appt.id,
    });
    return updated;
  }

  async adminList(query: PaginationDto & Record<string, string | undefined>) {
    const where = {
      ...(query.status ? { status: query.status as AppointmentStatus } : {}),
      ...(query.zoneId ? { zoneId: query.zoneId } : {}),
      ...(query.diagnosticianId ? { diagnosticianId: query.diagnosticianId } : {}),
      ...(query.serviceId ? { serviceId: query.serviceId } : {}),
    };
    const { page, limit, skip } = paginationOf(query);
    const [data, total] = await Promise.all([
      this.prisma.appointment.findMany({
        where,
        skip,
        take: limit,
        select: {
          id: true,
          reference: true,
          price: true,
          status: true,
          paymentStatus: true,
          interventionType: true,
          createdAt: true,
          service: { select: { name: true } },
          zone: { select: { name: true } },
          payment: { select: { id: true, status: true, reference: true } },
          customer: {
            select: { user: { select: { firstName: true, lastName: true, phone: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.appointment.count({ where }),
    ]);
    return paginate(data, total, page, limit);
  }

  async validate(adminId: string, id: string) {
    catalogCache.clearPrefix('admin:');
    const appt = await this.prisma.appointment.findUnique({
      where: { id },
      include: { payment: true, timeSlot: true, customer: true },
    });
    if (!appt) throw new NotFoundException();
    if (appt.payment?.status !== 'VERIFIED') {
      throw new BadRequestException('Le paiement doit être vérifié avant confirmation');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.timeSlot.update({
        where: { id: appt.timeSlotId },
        data: { status: SlotStatus.BOOKED, bookingExpiresAt: null },
      });
      return tx.appointment.update({
        where: { id },
        data: { status: AppointmentStatus.CONFIRMED, paymentStatus: 'VERIFIED' },
        include: appointmentInclude,
      });
    });
    await this.audit.log({
      userId: adminId,
      action: 'APPOINTMENT_VALIDATE',
      entityType: 'Appointment',
      entityId: id,
    });
    await this.notifications.notify(
      appt.customer.userId,
      'Rendez-vous confirmé',
      `Votre rendez-vous ${appt.reference} est confirmé.`,
    );
    return updated;
  }

  async reject(adminId: string, id: string, comment?: string) {
    const appt = await this.prisma.appointment.findUnique({ where: { id } });
    if (!appt) throw new NotFoundException();
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.timeSlot.update({
        where: { id: appt.timeSlotId },
        data: { status: SlotStatus.AVAILABLE, bookingExpiresAt: null },
      });
      return tx.appointment.update({
        where: { id },
        data: { status: AppointmentStatus.REJECTED, adminComment: comment },
        include: appointmentInclude,
      });
    });
    await this.audit.log({
      userId: adminId,
      action: 'APPOINTMENT_REJECT',
      entityType: 'Appointment',
      entityId: id,
      newValues: { comment },
    });
    return updated;
  }

  async assign(adminId: string, id: string, diagnosticianId: string, timeSlotId?: string) {
    const appt = await this.prisma.appointment.findUnique({ where: { id } });
    if (!appt) throw new NotFoundException();
    if (appt.status === AppointmentStatus.CONFIRMED && !timeSlotId) {
      throw new BadRequestException('Réaffectation d’un RDV confirmé : fournir un créneau');
    }
    const updated = await this.prisma.appointment.update({
      where: { id },
      data: {
        diagnosticianId,
        ...(timeSlotId ? { timeSlotId } : {}),
      },
      include: appointmentInclude,
    });
    await this.audit.log({
      userId: adminId,
      action: 'APPOINTMENT_ASSIGN',
      entityType: 'Appointment',
      entityId: id,
      newValues: { diagnosticianId, timeSlotId },
    });
    return updated;
  }

  async diagnosticianAppointments(userId: string) {
    const d = await this.prisma.diagnostician.findUnique({ where: { userId } });
    if (!d) throw new ForbiddenException();
    return this.prisma.appointment.findMany({
      where: {
        diagnosticianId: d.id,
        status: { in: ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'] },
      },
      include: appointmentInclude,
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateIntervention(userId: string, id: string, status: AppointmentStatus) {
    const d = await this.prisma.diagnostician.findUnique({ where: { userId } });
    const appt = await this.prisma.appointment.findUnique({ where: { id } });
    if (!d || !appt || appt.diagnosticianId !== d.id) throw new ForbiddenException();
    if (status !== AppointmentStatus.IN_PROGRESS && status !== AppointmentStatus.COMPLETED) {
      throw new BadRequestException('Statut non autorisé');
    }
    if (appt.status !== AppointmentStatus.CONFIRMED && appt.status !== AppointmentStatus.IN_PROGRESS) {
      throw new BadRequestException('Le rendez-vous n’est pas confirmé');
    }
    return this.prisma.appointment.update({
      where: { id },
      data: { status },
      include: appointmentInclude,
    });
  }

  async comment(id: string, adminComment: string) {
    return this.prisma.appointment.update({
      where: { id },
      data: { adminComment },
      include: appointmentInclude,
    });
  }

  async addReport(
    userId: string,
    id: string,
    body: { summary: string; findings?: string; recommendations?: string; attachments?: string[] },
  ) {
    const d = await this.prisma.diagnostician.findUnique({ where: { userId } });
    const appt = await this.prisma.appointment.findUnique({ where: { id } });
    if (!d || !appt || appt.diagnosticianId !== d.id) throw new ForbiddenException();
    return this.prisma.diagnosticReport.upsert({
      where: { appointmentId: id },
      create: { appointmentId: id, ...body },
      update: body,
    });
  }
}
