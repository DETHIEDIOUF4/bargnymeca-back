import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AppointmentStatus, PaymentStatus, UserRole } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { paginate, paginationOf, PaginationDto } from '../common/dto/pagination.dto';
import { catalogCache } from '../common/memory-cache';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class PaymentsService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private notifications: NotificationsService,
  ) {}

  async getOne(userId: string, id: string, role: UserRole) {
    const payment = await this.prisma.payment.findFirst({
      where: { OR: [{ id }, { reference: id }] },
      include: {
        appointment: { include: { customer: true } },
        order: { include: { customer: true } },
      },
    });
    if (!payment) throw new NotFoundException();
    if (role === UserRole.CUSTOMER) {
      const customer = await this.prisma.customerProfile.findUnique({ where: { userId } });
      const ownerId = payment.appointment?.customerId ?? payment.order?.customerId;
      if (!customer || ownerId !== customer.id) throw new ForbiddenException();
    }
    return payment;
  }

  async getByDevice(id: string, deviceId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { OR: [{ id }, { reference: id }] },
      include: { appointment: true, order: true },
    });
    if (!payment) throw new NotFoundException();
    if (!deviceId || payment.appointment?.guestDeviceId !== deviceId) {
      throw new ForbiddenException();
    }
    return payment;
  }

  async declareByDevice(id: string, deviceId: string, body: { transactionReference?: string }) {
    const payment = await this.getByDevice(id, deviceId);
    if (!['PENDING', 'REJECTED'].includes(payment.status)) {
      throw new BadRequestException('Déclaration impossible pour ce paiement');
    }
    const updated = await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: PaymentStatus.DECLARED,
        declaredAt: new Date(),
        transactionReference: body.transactionReference,
      },
    });
    if (payment.appointmentId) {
      await this.prisma.appointment.update({
        where: { id: payment.appointmentId },
        data: { paymentStatus: 'DECLARED', status: AppointmentStatus.AWAITING_VALIDATION },
      });
    }
    return updated;
  }

  async declare(
    userId: string,
    id: string,
    body: { transactionReference?: string },
    role: UserRole,
  ) {
    const payment = await this.getOne(userId, id, role);
    if (!['PENDING', 'REJECTED'].includes(payment.status)) {
      throw new BadRequestException('Déclaration impossible pour ce paiement');
    }
    const updated = await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: PaymentStatus.DECLARED,
        declaredAt: new Date(),
        transactionReference: body.transactionReference,
      },
    });
    if (payment.appointmentId) {
      await this.prisma.appointment.update({
        where: { id: payment.appointmentId },
        data: { paymentStatus: 'DECLARED', status: AppointmentStatus.AWAITING_VALIDATION },
      });
    }
    return updated;
  }

  async proof(userId: string, id: string, proofUrl: string, role: UserRole) {
    const payment = await this.getOne(userId, id, role);
    return this.prisma.payment.update({
      where: { id: payment.id },
      data: { proofUrl },
    });
  }

  async list(query: PaginationDto & { status?: PaymentStatus }) {
    const where = query.status ? { status: query.status } : {};
    const { page, limit, skip } = paginationOf(query);
    const [data, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        skip,
        take: limit,
        select: {
          id: true,
          reference: true,
          amount: true,
          status: true,
          paymentLink: true,
          transactionReference: true,
          appointmentId: true,
          orderId: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.payment.count({ where }),
    ]);
    return paginate(data, total, page, limit);
  }

  async setLink(adminId: string, id: string, paymentLink: string) {
    const payment = await this.prisma.payment.findUnique({ where: { id } });
    if (!payment) throw new NotFoundException();
    const updated = await this.prisma.payment.update({
      where: { id },
      data: { paymentLink },
    });
    await this.audit.log({
      userId: adminId,
      action: 'PAYMENT_LINK',
      entityType: 'Payment',
      entityId: id,
    });
    return updated;
  }

  async verify(adminId: string, id: string, transactionReference?: string) {
    catalogCache.clearPrefix('admin:');
    const payment = await this.prisma.payment.findUnique({
      where: { id },
      include: { appointment: { include: { customer: true } }, order: { include: { customer: true } } },
    });
    if (!payment) throw new NotFoundException();
    if (transactionReference) {
      const duplicate = await this.prisma.payment.findFirst({
        where: { transactionReference, id: { not: id } },
      });
      if (duplicate) throw new BadRequestException('Référence de transaction déjà utilisée');
    }
    const updated = await this.prisma.payment.update({
      where: { id },
      data: {
        status: PaymentStatus.VERIFIED,
        verifiedById: adminId,
        verifiedAt: new Date(),
        transactionReference: transactionReference ?? payment.transactionReference,
      },
    });
    if (payment.appointmentId) {
      await this.prisma.appointment.update({
        where: { id: payment.appointmentId },
        data: {
          paymentStatus: 'VERIFIED',
          status: 'AWAITING_VALIDATION',
        },
      });
      await this.notifications.notify(
        payment.appointment!.customer.userId,
        'Paiement vérifié',
        `Le paiement ${payment.reference} a été vérifié. Validation du rendez-vous en cours.`,
      );
    }
    if (payment.orderId) {
      await this.prisma.order.update({
        where: { id: payment.orderId },
        data: { status: 'PAID' },
      });
    }
    await this.audit.log({
      userId: adminId,
      action: 'PAYMENT_VERIFY',
      entityType: 'Payment',
      entityId: id,
    });
    return updated;
  }

  async reject(adminId: string, id: string) {
    const payment = await this.prisma.payment.findUnique({ where: { id } });
    if (!payment) throw new NotFoundException();
    const updated = await this.prisma.payment.update({
      where: { id },
      data: { status: PaymentStatus.REJECTED },
    });
    if (payment.appointmentId) {
      await this.prisma.appointment.update({
        where: { id: payment.appointmentId },
        data: { paymentStatus: 'REJECTED' },
      });
    }
    await this.audit.log({
      userId: adminId,
      action: 'PAYMENT_REJECT',
      entityType: 'Payment',
      entityId: id,
    });
    return updated;
  }

  async refundStatus(adminId: string, id: string, status: 'REFUND_PENDING' | 'REFUNDED') {
    const updated = await this.prisma.payment.update({
      where: { id },
      data: { status },
    });
    if (status === 'REFUNDED' && updated.appointmentId) {
      await this.prisma.appointment.update({
        where: { id: updated.appointmentId },
        data: { paymentStatus: 'REFUNDED' },
      });
    }
    await this.audit.log({
      userId: adminId,
      action: 'PAYMENT_REFUND',
      entityType: 'Payment',
      entityId: id,
      newValues: { status },
    });
    return updated;
  }
}
