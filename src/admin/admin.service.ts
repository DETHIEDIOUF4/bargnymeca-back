import { ConflictException, Injectable } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { DiagnosticianStatus, UserRole } from '@prisma/client';
import { catalogCache } from '../common/memory-cache';
import { normalizePhone, phoneEmail } from '../common/utils/phone';
import { PrismaService } from '../prisma/prisma.service';

const n = (v: unknown) => Number(v ?? 0);

@Injectable()
export class AdminService {
  constructor(private prisma: PrismaService) {}

  async dashboard() {
    return catalogCache.wrap('admin:dashboard', 20_000, async () => {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const todayEnd = new Date();
      todayEnd.setHours(23, 59, 59, 999);
      const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT
          (SELECT COUNT(*) FROM users WHERE role = 'CUSTOMER')::int AS customers,
          (SELECT COUNT(*) FROM diagnosticians WHERE status = 'ACTIVE')::int AS "activeDiagnosticians",
          (SELECT COUNT(*) FROM appointments a
            INNER JOIN time_slots ts ON ts.id = a.time_slot_id
            WHERE ts.start_at >= ${todayStart} AND ts.start_at <= ${todayEnd})::int AS "todayAppointments",
          (SELECT COUNT(*) FROM appointments WHERE status = 'PENDING_PAYMENT')::int AS "pendingPaymentAppointments",
          (SELECT COUNT(*) FROM payments WHERE status = 'DECLARED')::int AS "paymentsToVerify",
          (SELECT COUNT(*) FROM appointments WHERE status = 'AWAITING_VALIDATION')::int AS "appointmentsToValidate",
          (SELECT COUNT(*) FROM appointments WHERE status = 'CONFIRMED')::int AS "confirmedAppointments",
          (SELECT COUNT(*) FROM orders WHERE status IN ('PENDING','QUOTE_REQUESTED','AWAITING_PAYMENT','PROCESSING'))::int AS "pendingOrders",
          (SELECT COALESCE(SUM(price), 0) FROM appointments WHERE payment_status = 'VERIFIED')::int AS "diagnosticRevenue",
          (SELECT COALESCE(SUM(total), 0) FROM orders WHERE status IN ('PAID','PROCESSING','READY','SHIPPED','DELIVERED'))::int AS "partsRevenue",
          (SELECT COUNT(*) FROM products WHERE is_active = true AND stock_quantity <= min_stock)::int AS "lowStockProducts"
      `;
      const row = rows[0] ?? {};
      return {
        customers: n(row.customers),
        activeDiagnosticians: n(row.activeDiagnosticians),
        todayAppointments: n(row.todayAppointments),
        pendingPaymentAppointments: n(row.pendingPaymentAppointments),
        paymentsToVerify: n(row.paymentsToVerify),
        appointmentsToValidate: n(row.appointmentsToValidate),
        confirmedAppointments: n(row.confirmedAppointments),
        pendingOrders: n(row.pendingOrders),
        diagnosticRevenue: n(row.diagnosticRevenue),
        partsRevenue: n(row.partsRevenue),
        lowStockProducts: n(row.lowStockProducts),
      };
    });
  }

  async diagnosticians() {
    return catalogCache.wrap('admin:diagnosticians', 30_000, () =>
      this.prisma.diagnostician.findMany({
        select: {
          id: true,
          status: true,
          isAvailable: true,
          experienceYears: true,
          skills: true,
          biography: true,
          user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, isActive: true } },
          garages: { select: { garage: { select: { id: true, name: true } } } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    );
  }

  async createDiagnostician(body: {
    firstName: string;
    lastName: string;
    email?: string;
    phone: string;
    password: string;
    biography?: string;
    experienceYears?: number;
    skills?: string[];
    garageIds?: string[];
  }) {
    const phone = normalizePhone(body.phone);
    const email = (body.email || phoneEmail(phone)).toLowerCase();
    const exists = await this.prisma.user.findFirst({
      where: { OR: [{ phone }, { email }] },
    });
    if (exists) throw new ConflictException('Ce téléphone ou email est déjà utilisé');
    catalogCache.clearPrefix('admin:');
    const passwordHash = await bcrypt.hash(body.password, 10);
    return this.prisma.user.create({
      data: {
        firstName: body.firstName,
        lastName: body.lastName,
        email,
        phone,
        passwordHash,
        role: UserRole.DIAGNOSTICIAN,
        diagnostician: {
          create: {
            biography: body.biography,
            experienceYears: body.experienceYears,
            skills: body.skills ?? [],
            status: DiagnosticianStatus.ACTIVE,
            isAvailable: true,
            garages: body.garageIds
              ? { create: body.garageIds.map((garageId) => ({ garageId })) }
              : undefined,
          },
        },
      },
      include: { diagnostician: true },
    });
  }

  async setDiagnosticianStatus(id: string, status: DiagnosticianStatus, isAvailable?: boolean) {
    catalogCache.clearPrefix('admin:');
    return this.prisma.diagnostician.update({
      where: { id },
      data: { status, isAvailable: isAvailable ?? status === 'ACTIVE' },
    });
  }

  reports() {
    return {
      sales: this.prisma.order.groupBy({
        by: ['status'],
        _sum: { total: true },
        _count: true,
      }),
      appointments: this.prisma.appointment.groupBy({
        by: ['status'],
        _sum: { price: true },
        _count: true,
      }),
      inventory: this.prisma.product.findMany({
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          reference: true,
          stockQuantity: true,
          minStock: true,
          sellingPrice: true,
        },
        orderBy: { stockQuantity: 'asc' },
      }),
    };
  }

  auditLogs() {
    return this.prisma.auditLog.findMany({
      take: 40,
      orderBy: { createdAt: 'desc' },
      include: { user: { select: { firstName: true, lastName: true, email: true } } },
    });
  }
}
