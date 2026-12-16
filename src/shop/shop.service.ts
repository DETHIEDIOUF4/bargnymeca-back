import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DeliveryType, OrderStatus } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { paginate, paginationOf, PaginationDto } from '../common/dto/pagination.dto';
import { makeReference } from '../common/utils/references';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { WAVE_PAYMENT_LINK } from '../common/wave';

const PICKUP_FEE = 0;
const DELIVERY_FEE = 2000;

@Injectable()
export class ShopService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private notifications: NotificationsService,
  ) {}

  private async customerOf(userId: string) {
    const p = await this.prisma.customerProfile.findUnique({ where: { userId } });
    if (!p) throw new ForbiddenException('Profil client requis');
    return p;
  }

  async getCart(userId: string) {
    const customer = await this.customerOf(userId);
    const cart = await this.loadCart(customer.id);
    return this.withTotals(cart);
  }

  private async loadCart(customerId: string) {
    let cart = await this.prisma.cart.findFirst({
      where: { customerId },
      include: { items: { include: { product: { include: { images: true } } } } },
      orderBy: { createdAt: 'desc' },
    });
    if (!cart) {
      cart = await this.prisma.cart.create({
        data: { customerId },
        include: { items: { include: { product: { include: { images: true } } } } },
      });
    }
    return cart;
  }

  private withTotals(cart: Awaited<ReturnType<ShopService['loadCart']>>) {
    const items = cart.items.map((item) => {
      const { purchasePrice: _, ...product } = item.product;
      return { ...item, product };
    });
    const subtotal = items.reduce(
      (sum, item) => sum + item.product.sellingPrice * item.quantity,
      0,
    );
    return { ...cart, items, subtotal, currency: 'XOF' };
  }

  async addItem(userId: string, productId: string, quantity = 1) {
    const customer = await this.customerOf(userId);
    const product = await this.prisma.product.findUnique({ where: { id: productId } });
    if (!product || !product.isActive) throw new NotFoundException('Produit introuvable');
    const cart = await this.loadCart(customer.id);
    const existing = cart.items.find((i) => i.productId === productId);
    if (existing) {
      await this.prisma.cartItem.update({
        where: { id: existing.id },
        data: { quantity: existing.quantity + quantity },
      });
    } else {
      await this.prisma.cartItem.create({
        data: { cartId: cart.id, productId, quantity },
      });
    }
    return this.getCart(userId);
  }

  async updateItem(userId: string, itemId: string, quantity: number) {
    const customer = await this.customerOf(userId);
    const item = await this.prisma.cartItem.findUnique({
      where: { id: itemId },
      include: { cart: true },
    });
    if (!item || item.cart.customerId !== customer.id) throw new NotFoundException();
    if (quantity <= 0) {
      await this.prisma.cartItem.delete({ where: { id: itemId } });
    } else {
      await this.prisma.cartItem.update({ where: { id: itemId }, data: { quantity } });
    }
    return this.getCart(userId);
  }

  async removeItem(userId: string, itemId: string) {
    return this.updateItem(userId, itemId, 0);
  }

  async checkout(
    userId: string,
    body: {
      deliveryType: DeliveryType;
      deliveryAddress?: string;
      comment?: string;
    },
  ) {
    const customer = await this.customerOf(userId);
    const cart = await this.loadCart(customer.id);
    if (!cart.items.length) throw new BadRequestException('Panier vide');

    const needsQuote = cart.items.some(
      (i) => i.product.availabilityType === 'ON_ORDER' || i.product.stockQuantity < i.quantity,
    );

    return this.prisma.$transaction(async (tx) => {
      if (!needsQuote) {
        for (const item of cart.items) {
          const product = await tx.product.findUnique({ where: { id: item.productId } });
          if (!product || product.stockQuantity < item.quantity) {
            throw new BadRequestException(`Stock insuffisant pour ${product?.name ?? 'un produit'}`);
          }
          const next = product.stockQuantity - item.quantity;
          await tx.product.update({
            where: { id: product.id },
            data: {
              stockQuantity: next,
              availabilityType: next <= 0 ? 'OUT_OF_STOCK' : product.availabilityType,
            },
          });
          await tx.inventoryMovement.create({
            data: {
              productId: product.id,
              movementType: 'OUT',
              quantity: item.quantity,
              reason: 'Commande client',
              createdById: userId,
            },
          });
        }
      }

      const subtotal = cart.items.reduce(
        (sum, item) => sum + item.product.sellingPrice * item.quantity,
        0,
      );
      const deliveryFee = body.deliveryType === 'DELIVERY' ? DELIVERY_FEE : PICKUP_FEE;
      const order = await tx.order.create({
        data: {
          reference: makeReference('CMD'),
          customerId: customer.id,
          subtotal,
          deliveryFee,
          total: subtotal + deliveryFee,
          status: needsQuote ? OrderStatus.QUOTE_REQUESTED : OrderStatus.AWAITING_PAYMENT,
          deliveryType: body.deliveryType,
          deliveryAddress: body.deliveryAddress,
          comment: body.comment,
          items: {
            create: cart.items.map((item) => ({
              productId: item.productId,
              quantity: item.quantity,
              unitPrice: item.product.sellingPrice,
              totalPrice: item.product.sellingPrice * item.quantity,
            })),
          },
        },
        include: { items: { include: { product: true } } },
      });

      if (!needsQuote) {
        await tx.payment.create({
          data: {
            reference: makeReference('PAY'),
            orderId: order.id,
            amount: order.total,
            currency: 'XOF',
            provider: 'WAVE',
            paymentLink: WAVE_PAYMENT_LINK,
            status: 'PENDING',
          },
        });
      }

      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      return tx.order.findUnique({
        where: { id: order.id },
        include: { items: { include: { product: true } }, payment: true, quotes: true },
      });
    });
  }

  async myOrders(userId: string) {
    const customer = await this.customerOf(userId);
    return this.prisma.order.findMany({
      where: { customerId: customer.id },
      include: { items: { include: { product: { include: { images: true } } } }, payment: true, quotes: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getOrder(userId: string, id: string, isAdmin = false) {
    const order = await this.prisma.order.findFirst({
      where: { OR: [{ id }, { reference: id }] },
      include: {
        items: { include: { product: { include: { images: true } } } },
        payment: true,
        quotes: true,
        customer: { include: { user: { select: { firstName: true, lastName: true, phone: true, email: true } } } },
      },
    });
    if (!order) throw new NotFoundException();
    if (!isAdmin) {
      const customer = await this.customerOf(userId);
      if (order.customerId !== customer.id) throw new ForbiddenException();
    }
    return order;
  }

  async adminOrders(query: PaginationDto & { status?: OrderStatus }) {
    const where = query.status ? { status: query.status } : {};
    const { page, limit, skip } = paginationOf(query);
    const [data, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        skip,
        take: limit,
        select: {
          id: true,
          reference: true,
          total: true,
          status: true,
          createdAt: true,
          customer: { select: { user: { select: { firstName: true, lastName: true, phone: true } } } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.order.count({ where }),
    ]);
    return paginate(data, total, page, limit);
  }

  async setStatus(adminId: string, id: string, status: OrderStatus) {
    const order = await this.prisma.order.update({ where: { id }, data: { status } });
    await this.audit.log({
      userId: adminId,
      action: 'ORDER_STATUS',
      entityType: 'Order',
      entityId: id,
      newValues: { status },
    });
    return order;
  }

  async createQuote(
    adminId: string,
    orderId: string,
    body: { description: string; totalAmount: number; validDays?: number },
  ) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException();
    const quote = await this.prisma.quote.create({
      data: {
        customerId: order.customerId,
        orderId,
        reference: makeReference('DEV'),
        description: body.description,
        totalAmount: body.totalAmount,
        status: 'SENT',
        validUntil: new Date(Date.now() + (body.validDays ?? 7) * 86400000),
        createdById: adminId,
      },
    });
    await this.prisma.order.update({
      where: { id: orderId },
      data: { status: 'QUOTE_SENT', total: body.totalAmount },
    });
    await this.audit.log({
      userId: adminId,
      action: 'QUOTE_SENT',
      entityType: 'Quote',
      entityId: quote.id,
    });
    return quote;
  }

  async acceptQuote(userId: string, orderId: string) {
    const order = await this.getOrder(userId, orderId);
    const quote = order.quotes.find((q) => q.status === 'SENT');
    if (!quote) throw new BadRequestException('Aucun devis à accepter');
    if (quote.validUntil < new Date()) throw new BadRequestException('Devis expiré');
    await this.prisma.quote.update({ where: { id: quote.id }, data: { status: 'ACCEPTED' } });
    const payment = await this.prisma.payment.upsert({
      where: { orderId: order.id },
      update: { amount: quote.totalAmount },
      create: {
        reference: makeReference('PAY'),
        orderId: order.id,
        amount: quote.totalAmount,
        currency: 'XOF',
        provider: 'WAVE',
        paymentLink: WAVE_PAYMENT_LINK,
        status: 'PENDING',
      },
    });
    await this.prisma.order.update({
      where: { id: order.id },
      data: { status: 'AWAITING_PAYMENT', total: quote.totalAmount },
    });
    return { orderId: order.id, payment };
  }
}
