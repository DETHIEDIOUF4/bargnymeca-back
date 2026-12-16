import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AppointmentStatus, InterventionType, UserRole } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { PaginationDto } from '../common/dto/pagination.dto';
import { AppointmentsService } from './appointments.service';

@ApiTags('appointments')
@ApiBearerAuth()
@Controller()
export class AppointmentsController {
  constructor(private appointments: AppointmentsService) {}

  @Public()
  @Post('appointments/guest')
  createGuest(
    @Body()
    body: {
      serviceId: string;
      zoneId: string;
      interventionType: InterventionType;
      timeSlotId: string;
      vehicle?: {
        brand: string;
        model: string;
        year: number;
        engine?: string;
        registration?: string;
        mileage?: string | number;
      };
      garageId?: string;
      interventionAddress?: string;
      city?: string;
      neighborhood?: string;
      contactPhone: string;
      guestName: string;
      deviceId: string;
      notes?: string;
      problemDescription: string;
    },
  ) {
    const vehicle = body.vehicle
      ? { ...body.vehicle, year: Number(body.vehicle.year), mileage: body.vehicle.mileage ? Number(body.vehicle.mileage) : undefined }
      : undefined;
    return this.appointments.create(null, { ...body, vehicle });
  }

  @Public()
  @Get('appointments/guest')
  guestList(@Query('deviceId') deviceId: string) {
    return this.appointments.byDevice(deviceId);
  }

  @Public()
  @Get('appointments/guest/:id')
  guestOne(@Param('id') id: string, @Query('deviceId') deviceId: string) {
    return this.appointments.getByDevice(id, deviceId);
  }

  @Public()
  @Post('appointments/guest/:id/cancel')
  guestCancel(
    @Param('id') id: string,
    @Body() body: { deviceId: string; requestRefund?: boolean },
  ) {
    return this.appointments.cancelByDevice(id, body.deviceId, Boolean(body.requestRefund));
  }

  @Public()
  @Post('appointments/guest/:id/reschedule')
  guestReschedule(
    @Param('id') id: string,
    @Body() body: { deviceId: string; timeSlotId: string },
  ) {
    return this.appointments.rescheduleByDevice(id, body.deviceId, body.timeSlotId);
  }

  @Post('appointments')
  create(
    @CurrentUser('id') userId: string,
    @Body()
    body: {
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
    },
  ) {
    return this.appointments.create(userId, body);
  }

  @Get('appointments/me')
  mine(@CurrentUser('id') userId: string) {
    return this.appointments.mine(userId);
  }

  @Get('appointments/:id')
  one(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: UserRole,
    @Param('id') id: string,
  ) {
    return this.appointments.getOne(userId, id, role);
  }

  @Post('appointments/:id/reschedule')
  reschedule(
    @CurrentUser('id') userId: string,
    @Body() body: { timeSlotId: string },
    @Param('id') id: string,
  ) {
    return this.appointments.reschedule(userId, id, body.timeSlotId);
  }

  @Post('appointments/:id/cancel')
  cancel(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: UserRole,
    @Param('id') id: string,
    @Body() body: { requestRefund?: boolean },
  ) {
    return this.appointments.cancel(userId, id, role, Boolean(body.requestRefund));
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/appointments')
  adminList(@Query() query: PaginationDto & Record<string, string | undefined>) {
    return this.appointments.adminList(query);
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch('admin/appointments/:id/validate')
  validate(@CurrentUser('id') adminId: string, @Param('id') id: string) {
    return this.appointments.validate(adminId, id);
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch('admin/appointments/:id/reject')
  reject(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
    @Body('comment') comment?: string,
  ) {
    return this.appointments.reject(adminId, id, comment);
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch('admin/appointments/:id/assign')
  assign(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
    @Body() body: { diagnosticianId: string; timeSlotId?: string },
  ) {
    return this.appointments.assign(adminId, id, body.diagnosticianId, body.timeSlotId);
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch('admin/appointments/:id/comment')
  comment(@Param('id') id: string, @Body('adminComment') adminComment: string) {
    return this.appointments.comment(id, adminComment);
  }

  @Get('diagnosticians/appointments')
  diagList(@CurrentUser('id') userId: string) {
    return this.appointments.diagnosticianAppointments(userId);
  }

  @Patch('diagnosticians/appointments/:id/status')
  diagStatus(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body('status') status: AppointmentStatus,
  ) {
    return this.appointments.updateIntervention(userId, id, status);
  }

  @Post('diagnosticians/appointments/:id/report')
  report(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body()
    body: {
      summary: string;
      findings?: string;
      recommendations?: string;
      attachments?: string[];
    },
  ) {
    return this.appointments.addReport(userId, id, body);
  }
}
