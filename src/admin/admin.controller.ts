import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DiagnosticianStatus, UserRole } from '@prisma/client';
import { Roles } from '../common/decorators/roles.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { AdminService } from './admin.service';

@ApiTags('admin')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
@Controller('admin')
export class AdminController {
  constructor(
    private admin: AdminService,
    private prisma: PrismaService,
  ) {}

  @Get('dashboard')
  dashboard() {
    return this.admin.dashboard();
  }

  @Get('diagnosticians')
  diagnosticians() {
    return this.admin.diagnosticians();
  }

  @Post('diagnosticians')
  createDiagnostician(
    @Body()
    body: {
      firstName: string;
      lastName: string;
      email?: string;
      phone: string;
      password: string;
      biography?: string;
      experienceYears?: number;
      skills?: string[];
      garageIds?: string[];
    },
  ) {
    return this.admin.createDiagnostician(body);
  }

  @Patch('diagnosticians/:id/status')
  status(
    @Param('id') id: string,
    @Body() body: { status: DiagnosticianStatus; isAvailable?: boolean },
  ) {
    return this.admin.setDiagnosticianStatus(id, body.status, body.isAvailable);
  }

  @Get('reports/sales')
  async sales() {
    return (await this.admin.reports()).sales;
  }

  @Get('reports/appointments')
  async appointments() {
    return (await this.admin.reports()).appointments;
  }

  @Get('reports/inventory')
  async inventory() {
    return (await this.admin.reports()).inventory;
  }

  @Get('audit-logs')
  logs() {
    return this.admin.auditLogs();
  }

  @Get('categories')
  categories() {
    return this.prisma.category.findMany({ orderBy: { name: 'asc' } });
  }

  @Post('categories')
  createCategory(@Body() body: { name: string; slug: string; description?: string }) {
    return this.prisma.category.create({ data: body });
  }
}
