import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SlotStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AvailabilityService {
  constructor(private prisma: PrismaService) {}

  async releaseExpiredHolds() {
    const expired = await this.prisma.timeSlot.findMany({
      where: {
        status: SlotStatus.HELD,
        bookingExpiresAt: { lt: new Date() },
      },
    });
    for (const slot of expired) {
      await this.prisma.$transaction(async (tx) => {
        await tx.timeSlot.update({
          where: { id: slot.id },
          data: { status: SlotStatus.AVAILABLE, bookingExpiresAt: null },
        });
        await tx.appointment.updateMany({
          where: {
            timeSlotId: slot.id,
            status: { in: ['PENDING_PAYMENT', 'AWAITING_VALIDATION'] },
          },
          data: { status: 'CANCELLED' },
        });
      });
    }
  }

  async publicSlots(params: {
    serviceId?: string;
    zoneId?: string;
    interventionType?: string;
    dateFrom?: string;
    dateTo?: string;
    garageId?: string;
  }) {
    await this.releaseExpiredHolds();
    const from = params.dateFrom ? new Date(params.dateFrom) : new Date();
    const to = params.dateTo
      ? new Date(params.dateTo)
      : new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    return this.prisma.timeSlot.findMany({
      where: {
        status: SlotStatus.AVAILABLE,
        startAt: { gte: from > new Date() ? from : new Date(), lte: to },
        ...(params.garageId ? { garageId: params.garageId } : {}),
        diagnostician: { status: 'ACTIVE', isAvailable: true },
      },
      include: {
        diagnostician: { include: { user: { select: { firstName: true, lastName: true } } } },
        garage: true,
      },
      orderBy: { startAt: 'asc' },
    });
  }

  async myDiagnostician(userId: string) {
    const d = await this.prisma.diagnostician.findUnique({ where: { userId } });
    if (!d) throw new ForbiddenException('Espace diagnostiqueur requis');
    return d;
  }

  async myPlanning(userId: string, dateFrom?: string, dateTo?: string) {
    const d = await this.myDiagnostician(userId);
    await this.releaseExpiredHolds();
    return this.prisma.timeSlot.findMany({
      where: {
        diagnosticianId: d.id,
        startAt: {
          gte: dateFrom ? new Date(dateFrom) : new Date(Date.now() - 7 * 86400000),
          lte: dateTo ? new Date(dateTo) : new Date(Date.now() + 30 * 86400000),
        },
      },
      include: { appointment: true, garage: true },
      orderBy: { startAt: 'asc' },
    });
  }

  async setRules(
    userId: string,
    rules: {
      dayOfWeek: number;
      startTime: string;
      endTime: string;
      durationMinutes: number;
      breakMinutes?: number;
    }[],
  ) {
    const d = await this.myDiagnostician(userId);
    await this.prisma.availabilityRule.deleteMany({ where: { diagnosticianId: d.id } });
    return this.prisma.availabilityRule.createMany({
      data: rules.map((r) => ({ ...r, diagnosticianId: d.id })),
    });
  }

  async generate(userId: string, daysAhead = 14, garageId?: string) {
    const d = await this.myDiagnostician(userId);
    const rules = await this.prisma.availabilityRule.findMany({
      where: { diagnosticianId: d.id, isActive: true },
    });
    if (!rules.length) throw new BadRequestException('Définissez d’abord vos horaires');
    const created = [];
    const now = new Date();
    for (let i = 0; i < daysAhead; i++) {
      const day = new Date(now);
      day.setDate(now.getDate() + i);
      day.setHours(0, 0, 0, 0);
      const dow = day.getDay();
      const rule = rules.find((r) => r.dayOfWeek === dow);
      if (!rule) continue;
      const [sh, sm] = rule.startTime.split(':').map(Number);
      const [eh, em] = rule.endTime.split(':').map(Number);
      let cursor = new Date(day);
      cursor.setHours(sh, sm, 0, 0);
      const end = new Date(day);
      end.setHours(eh, em, 0, 0);
      while (cursor.getTime() + rule.durationMinutes * 60000 <= end.getTime()) {
        const startAt = new Date(cursor);
        const endAt = new Date(cursor.getTime() + rule.durationMinutes * 60000);
        if (startAt > new Date()) {
          const overlap = await this.prisma.timeSlot.findFirst({
            where: {
              diagnosticianId: d.id,
              startAt: { lt: endAt },
              endAt: { gt: startAt },
              status: { not: SlotStatus.BLOCKED },
            },
          });
          if (!overlap) {
            created.push(
              await this.prisma.timeSlot.create({
                data: {
                  diagnosticianId: d.id,
                  garageId,
                  startAt,
                  endAt,
                  status: SlotStatus.AVAILABLE,
                },
              }),
            );
          }
        }
        cursor = new Date(endAt.getTime() + rule.breakMinutes * 60000);
      }
    }
    return { created: created.length };
  }

  async block(
    userId: string,
    body: { startAt: string; endAt: string; reason?: string },
    role: UserRole,
  ) {
    const diagnosticianId =
      role === UserRole.ADMIN || role === UserRole.SUPER_ADMIN
        ? undefined
        : (await this.myDiagnostician(userId)).id;
    const startAt = new Date(body.startAt);
    const endAt = new Date(body.endAt);
    const slots = await this.prisma.timeSlot.findMany({
      where: {
        ...(diagnosticianId ? { diagnosticianId } : {}),
        startAt: { lt: endAt },
        endAt: { gt: startAt },
        status: SlotStatus.AVAILABLE,
      },
    });
    await this.prisma.timeSlot.updateMany({
      where: { id: { in: slots.map((s) => s.id) } },
      data: { status: SlotStatus.BLOCKED },
    });
    if (!slots.length) {
      if (!diagnosticianId) throw new BadRequestException('Aucun créneau à bloquer');
      await this.prisma.timeSlot.create({
        data: {
          diagnosticianId,
          startAt,
          endAt,
          status: SlotStatus.BLOCKED,
        },
      });
    }
    return { blocked: Math.max(slots.length, 1) };
  }

  async removeSlot(userId: string, id: string, role: UserRole) {
    const slot = await this.prisma.timeSlot.findUnique({ where: { id } });
    if (!slot) throw new NotFoundException();
    if (role !== UserRole.ADMIN && role !== UserRole.SUPER_ADMIN) {
      const d = await this.myDiagnostician(userId);
      if (slot.diagnosticianId !== d.id) throw new ForbiddenException();
    }
    if (slot.status === SlotStatus.BOOKED) {
      throw new BadRequestException('Créneau confirmé : passez par l’administration');
    }
    await this.prisma.timeSlot.delete({ where: { id } });
    return { success: true };
  }
}
