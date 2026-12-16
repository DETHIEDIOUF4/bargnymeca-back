import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InterventionType, Prisma, UserRole } from '@prisma/client';
import { paginate, PaginationDto } from '../common/dto/pagination.dto';
import { catalogCache } from '../common/memory-cache';
import { PrismaService } from '../prisma/prisma.service';
import { slugify } from '../common/utils/references';

const TTL = 90_000;

@Injectable()
export class CatalogService implements OnModuleInit {
  private readonly log = new Logger(CatalogService.name);
  constructor(private prisma: PrismaService) {}

  async onModuleInit() {
    try {
      await Promise.all([
        this.services(),
        this.zones(),
        this.categories(),
        this.products({ page: 1, limit: 20 }),
      ]);
      this.log.log('Catalogue préchargé');
    } catch (e) {
      this.log.warn(`Préchargement catalogue: ${(e as Error).message}`);
    }
  }

  private bust() {
    catalogCache.clearPrefix('cat:');
  }

  zones(activeOnly = true) {
    return catalogCache.wrap(`cat:zones:${activeOnly}`, TTL, () =>
      this.prisma.zone.findMany({
        where: activeOnly ? { isActive: true } : undefined,
        orderBy: { name: 'asc' },
      }),
    );
  }

  zone(id: string) {
    return this.prisma.zone.findUnique({ where: { id }, include: { prices: true } });
  }

  createZone(data: { name: string; code: string; description?: string; extraFee?: number }) {
    this.bust();
    return this.prisma.zone.create({ data });
  }

  updateZone(id: string, data: Prisma.ZoneUpdateInput) {
    this.bust();
    return this.prisma.zone.update({ where: { id }, data });
  }

  disableZone(id: string) {
    this.bust();
    return this.prisma.zone.update({ where: { id }, data: { isActive: false } });
  }

  services(activeOnly = true) {
    return catalogCache.wrap(`cat:services:${activeOnly}`, TTL, () =>
      this.prisma.diagnosticService.findMany({
        where: activeOnly ? { isActive: true } : undefined,
        select: {
          id: true,
          name: true,
          slug: true,
          description: true,
          durationMinutes: true,
          imageUrl: true,
          isActive: true,
          prices: {
            where: { isActive: true },
            select: {
              id: true,
              price: true,
              interventionType: true,
              zoneId: true,
              zone: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: { name: 'asc' },
      }),
    );
  }

  service(id: string) {
    return this.prisma.diagnosticService.findFirst({
      where: { OR: [{ id }, { slug: id }] },
      include: { prices: { include: { zone: true } } },
    });
  }

  createService(data: {
    name: string;
    description: string;
    durationMinutes: number;
    imageUrl?: string;
  }) {
    this.bust();
    return this.prisma.diagnosticService.create({
      data: { ...data, slug: slugify(data.name) },
    });
  }

  updateService(id: string, data: Prisma.DiagnosticServiceUpdateInput) {
    this.bust();
    return this.prisma.diagnosticService.update({ where: { id }, data });
  }

  garages(activeOnly = true) {
    return catalogCache.wrap(`cat:garages:${activeOnly}`, TTL, () =>
      this.prisma.garage.findMany({
        where: activeOnly ? { isActive: true } : undefined,
        include: { zone: { select: { id: true, name: true } } },
        orderBy: { name: 'asc' },
      }),
    );
  }

  createGarage(data: {
    name: string;
    address: string;
    zoneId: string;
    phone?: string;
    latitude?: number;
    longitude?: number;
  }) {
    this.bust();
    return this.prisma.garage.create({ data });
  }

  updateGarage(id: string, data: Prisma.GarageUpdateInput) {
    this.bust();
    return this.prisma.garage.update({ where: { id }, data });
  }

  pricing() {
    return catalogCache.wrap('cat:pricing', TTL, () =>
      this.prisma.zonePrice.findMany({
        where: { isActive: true },
        select: {
          id: true,
          price: true,
          interventionType: true,
          zoneId: true,
          serviceId: true,
          zone: { select: { id: true, name: true } },
          service: { select: { id: true, name: true } },
        },
        orderBy: [{ zone: { name: 'asc' } }, { service: { name: 'asc' } }],
      }),
    );
  }

  async quotePrice(params: {
    serviceId: string;
    zoneId: string;
    interventionType: InterventionType;
  }) {
    const now = new Date();
    const price = await this.prisma.zonePrice.findFirst({
      where: {
        serviceId: params.serviceId,
        zoneId: params.zoneId,
        interventionType: params.interventionType,
        isActive: true,
        validFrom: { lte: now },
        OR: [{ validUntil: null }, { validUntil: { gte: now } }],
      },
      include: { zone: true, service: true },
      orderBy: { validFrom: 'desc' },
    });
    if (!price) {
      throw new NotFoundException('Aucun tarif pour cette combinaison');
    }
    return {
      price: price.price + (price.zone.extraFee || 0),
      basePrice: price.price,
      extraFee: price.zone.extraFee,
      currency: 'XOF',
      service: price.service,
      zone: price.zone,
      interventionType: params.interventionType,
    };
  }

  createPrice(data: {
    zoneId: string;
    serviceId: string;
    interventionType: InterventionType;
    price: number;
    validFrom?: Date;
    validUntil?: Date;
  }) {
    this.bust();
    return this.prisma.zonePrice.create({ data });
  }

  updatePrice(id: string, data: Prisma.ZonePriceUpdateInput) {
    this.bust();
    return this.prisma.zonePrice.update({ where: { id }, data });
  }

  categories() {
    return catalogCache.wrap('cat:categories', TTL, () =>
      this.prisma.category.findMany({
        where: { isActive: true },
        select: { id: true, name: true, slug: true, parentId: true },
        orderBy: { name: 'asc' },
      }),
    );
  }

  async products(
    query: PaginationDto & {
      category?: string;
      brand?: string;
      q?: string;
      sort?: string;
      availability?: string;
      vehicleBrand?: string;
      vehicleModel?: string;
    },
    includePurchasePrice = false,
  ) {
    const where: Prisma.ProductWhereInput = {
      ...(includePurchasePrice ? {} : { isActive: true }),
      ...(query.category ? { category: { slug: query.category } } : {}),
      ...(query.brand ? { brand: { equals: query.brand, mode: 'insensitive' } } : {}),
      ...(query.availability ? { availabilityType: query.availability as never } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { reference: { contains: query.q, mode: 'insensitive' } },
              { brand: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.vehicleBrand
        ? {
            compatibilities: {
              some: {
                brand: { contains: query.vehicleBrand, mode: 'insensitive' },
                ...(query.vehicleModel
                  ? { model: { contains: query.vehicleModel, mode: 'insensitive' } }
                  : {}),
              },
            },
          }
        : {}),
    };
    const orderBy: Prisma.ProductOrderByWithRelationInput =
      query.sort === 'price_asc'
        ? { sellingPrice: 'asc' }
        : query.sort === 'price_desc'
          ? { sellingPrice: 'desc' }
          : query.sort === 'stock'
            ? { stockQuantity: 'desc' }
            : { createdAt: 'desc' };

    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;
    const cacheKey = `cat:products:${JSON.stringify({
      ...query,
      page,
      limit,
      includePurchasePrice,
    })}`;
    const run = async () => {
      const [items, total] = await Promise.all([
        this.prisma.product.findMany({
          where,
          skip: (page - 1) * limit,
          take: limit,
          orderBy,
          select: {
            id: true,
            name: true,
            slug: true,
            brand: true,
            reference: true,
            sellingPrice: true,
            purchasePrice: includePurchasePrice,
            stockQuantity: true,
            minStock: includePurchasePrice,
            description: includePurchasePrice,
            isActive: true,
            availabilityType: true,
            category: { select: { id: true, name: true, slug: true } },
            images: {
              take: includePurchasePrice ? 12 : 1,
              orderBy: { isPrimary: 'desc' },
              select: { id: true, imageUrl: true, isPrimary: true },
            },
          },
        }),
        this.prisma.product.count({ where }),
      ]);
      const data = includePurchasePrice
        ? items
        : items.map(({ purchasePrice: _, ...rest }) => rest);
      return paginate(data, total, page, limit);
    };
    if (includePurchasePrice) return run();
    return catalogCache.wrap(cacheKey, TTL, run);
  }

  async product(slug: string, role?: UserRole) {
    const product = await catalogCache.wrap(`cat:product:${slug}`, TTL, () =>
      this.prisma.product.findFirst({
        where: { OR: [{ slug }, { id: slug }], isActive: true },
        include: { images: true, category: true, compatibilities: true },
      }),
    );
    if (!product) throw new NotFoundException('Produit introuvable');
    if (role !== UserRole.ADMIN && role !== UserRole.SUPER_ADMIN && role !== UserRole.STOCK_MANAGER) {
      const { purchasePrice: _, ...rest } = product;
      return rest;
    }
    return product;
  }

  async createProduct(data: {
    categoryId: string;
    name: string;
    reference: string;
    brand: string;
    description: string;
    purchasePrice: number;
    sellingPrice: number;
    stockQuantity?: number;
    minStock?: number;
    availabilityType?: 'IN_STOCK' | 'ON_ORDER' | 'OUT_OF_STOCK';
    imageUrl?: string;
    imageUrls?: string[];
  }) {
    this.bust();
    const { imageUrl, imageUrls, ...rest } = data;
    const urls = [...(imageUrls ?? []), ...(imageUrl ? [imageUrl] : [])].filter(Boolean);
    return this.prisma.product.create({
      data: {
        ...rest,
        slug: slugify(`${data.name}-${data.reference}`),
        images: urls.length
          ? { create: urls.map((url, i) => ({ imageUrl: url, isPrimary: i === 0 })) }
          : undefined,
      },
      include: { images: true, category: true },
    });
  }

  async adminProduct(id: string) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: { images: { orderBy: { isPrimary: 'desc' } }, category: true, compatibilities: true },
    });
    if (!product) throw new NotFoundException('Produit introuvable');
    return product;
  }

  async updateProduct(
    id: string,
    data: {
      name?: string;
      reference?: string;
      brand?: string;
      description?: string;
      purchasePrice?: number;
      sellingPrice?: number;
      stockQuantity?: number;
      minStock?: number;
      availabilityType?: 'IN_STOCK' | 'ON_ORDER' | 'OUT_OF_STOCK';
      categoryId?: string;
      isActive?: boolean;
    },
  ) {
    const current = await this.prisma.product.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Produit introuvable');
    const num = (v: unknown) =>
      v === undefined || v === null || v === '' ? undefined : Number(v);
    const name = data.name?.trim() || current.name;
    const reference = data.reference?.trim() || current.reference;
    this.bust();
    try {
      return await this.prisma.product.update({
        where: { id },
        data: {
          name,
          reference,
          brand: data.brand?.trim() ?? current.brand,
          description: data.description ?? current.description,
          purchasePrice: num(data.purchasePrice) ?? current.purchasePrice,
          sellingPrice: num(data.sellingPrice) ?? current.sellingPrice,
          stockQuantity: num(data.stockQuantity) ?? current.stockQuantity,
          minStock: num(data.minStock) ?? current.minStock,
          availabilityType: data.availabilityType ?? current.availabilityType,
          categoryId: data.categoryId || current.categoryId,
          isActive: data.isActive ?? current.isActive,
          slug: slugify(`${name}-${reference}`),
        },
        include: { images: true, category: true },
      });
    } catch (e) {
      const err = e as { code?: string };
      if (err.code === 'P2002') {
        throw new BadRequestException('Référence ou identifiant déjà utilisé');
      }
      throw e;
    }
  }

  disableProduct(id: string) {
    this.bust();
    return this.prisma.product.update({ where: { id }, data: { isActive: false } });
  }

  async addImage(productId: string, imageUrl: string, isPrimary = false) {
    this.bust();
    if (isPrimary) {
      await this.prisma.productImage.updateMany({
        where: { productId },
        data: { isPrimary: false },
      });
    }
    return this.prisma.productImage.create({
      data: { productId, imageUrl, isPrimary },
    });
  }

  async removeImage(imageId: string) {
    this.bust();
    return this.prisma.productImage.delete({ where: { id: imageId } });
  }

  async adjustStock(productId: string, quantity: number, reason: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findUnique({ where: { id: productId } });
      if (!product) throw new NotFoundException('Produit introuvable');
      const next = product.stockQuantity + quantity;
      if (next < 0) throw new BadRequestException('Le stock ne peut pas être négatif');
      const updated = await tx.product.update({
        where: { id: productId },
        data: {
          stockQuantity: next,
          availabilityType:
            next <= 0 ? 'OUT_OF_STOCK' : product.availabilityType === 'OUT_OF_STOCK' ? 'IN_STOCK' : product.availabilityType,
        },
      });
      await tx.inventoryMovement.create({
        data: {
          productId,
          movementType: quantity >= 0 ? 'IN' : 'OUT',
          quantity: Math.abs(quantity),
          reason,
          createdById: userId,
        },
      });
      this.bust();
      return updated;
    });
  }
}
