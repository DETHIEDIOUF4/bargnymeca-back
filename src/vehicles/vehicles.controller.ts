import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('vehicles')
@ApiBearerAuth()
@Controller('vehicles')
export class VehiclesController {
  constructor(private prisma: PrismaService) {}

  private async customerId(userId: string) {
    const profile = await this.prisma.customerProfile.findUnique({
      where: { userId },
    });
    if (!profile) throw new NotFoundException('Profil client introuvable');
    return profile.id;
  }

  @Get()
  async list(@CurrentUser('id') userId: string) {
    const customerId = await this.customerId(userId);
    return this.prisma.vehicle.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Post()
  async create(
    @CurrentUser('id') userId: string,
    @Body()
    body: {
      brand: string;
      model: string;
      year: number;
      engine?: string;
      registration?: string;
      mileage?: number;
      photoUrl?: string;
    },
  ) {
    const customerId = await this.customerId(userId);
    return this.prisma.vehicle.create({ data: { ...body, customerId } });
  }

  @Get(':id')
  async one(@CurrentUser('id') userId: string, @Param('id') id: string) {
    const customerId = await this.customerId(userId);
    return this.prisma.vehicle.findFirst({ where: { id, customerId } });
  }

  @Patch(':id')
  async update(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const customerId = await this.customerId(userId);
    const vehicle = await this.prisma.vehicle.findFirst({ where: { id, customerId } });
    if (!vehicle) throw new NotFoundException();
    return this.prisma.vehicle.update({ where: { id }, data: body });
  }

  @Delete(':id')
  async remove(@CurrentUser('id') userId: string, @Param('id') id: string) {
    const customerId = await this.customerId(userId);
    const vehicle = await this.prisma.vehicle.findFirst({ where: { id, customerId } });
    if (!vehicle) throw new NotFoundException();
    await this.prisma.vehicle.delete({ where: { id } });
    return { success: true };
  }
}
