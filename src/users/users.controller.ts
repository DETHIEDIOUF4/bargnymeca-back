import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { UpdateProfileDto } from '../auth/dto/auth.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { PaginationDto, paginate, paginationOf } from '../common/dto/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';

@ApiTags('users')
@ApiBearerAuth()
@Controller()
export class UsersController {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  @Get('users/me')
  async me(@CurrentUser('id') userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        role: true,
        isActive: true,
        customerProfile: true,
        diagnostician: true,
      },
    });
  }

  @Patch('users/me')
  async updateMe(@CurrentUser('id') userId: string, @Body() dto: UpdateProfileDto) {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
        customerProfile: {
          upsert: {
            create: {
              address: dto.address,
              city: dto.city,
              neighborhood: dto.neighborhood,
              zoneId: dto.zoneId,
            },
            update: {
              address: dto.address,
              city: dto.city,
              neighborhood: dto.neighborhood,
              zoneId: dto.zoneId,
            },
          },
        },
      },
      include: { customerProfile: true },
    });
    const { passwordHash: _, ...safe } = user;
    return safe;
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/users')
  async list(@Query() query: PaginationDto, @Query('role') role?: UserRole) {
    const where = role ? { role } : {};
    const { page, limit, skip } = paginationOf(query);
    const [data, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          role: true,
          isActive: true,
          createdAt: true,
        },
      }),
      this.prisma.user.count({ where }),
    ]);
    return paginate(data, total, page, limit);
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/users/:id')
  detail(@Param('id') id: string) {
    return this.prisma.user.findUnique({
      where: { id },
      include: { customerProfile: true, diagnostician: true },
    });
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch('admin/users/:id/status')
  async status(
    @Param('id') id: string,
    @Body('isActive') isActive: boolean,
    @CurrentUser('id') adminId: string,
  ) {
    const user = await this.prisma.user.update({
      where: { id },
      data: { isActive },
    });
    await this.audit.log({
      userId: adminId,
      action: isActive ? 'USER_ACTIVATE' : 'USER_DEACTIVATE',
      entityType: 'User',
      entityId: id,
    });
    const { passwordHash: _, ...safe } = user;
    return safe;
  }
}
