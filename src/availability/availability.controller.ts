import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { AvailabilityService } from './availability.service';

@ApiTags('availability')
@Controller()
export class AvailabilityController {
  constructor(private availability: AvailabilityService) {}

  @Public()
  @Get('availability')
  list(
    @Query('service_id') serviceId?: string,
    @Query('zone_id') zoneId?: string,
    @Query('intervention_type') interventionType?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('garage_id') garageId?: string,
  ) {
    return this.availability.publicSlots({
      serviceId,
      zoneId,
      interventionType,
      dateFrom,
      dateTo,
      garageId,
    });
  }

  @ApiBearerAuth()
  @Get('diagnosticians/me/availability')
  mine(
    @CurrentUser('id') userId: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
  ) {
    return this.availability.myPlanning(userId, dateFrom, dateTo);
  }

  @ApiBearerAuth()
  @Post('diagnosticians/me/availability/rules')
  rules(
    @CurrentUser('id') userId: string,
    @Body()
    body: {
      rules: {
        dayOfWeek: number;
        startTime: string;
        endTime: string;
        durationMinutes: number;
        breakMinutes?: number;
      }[];
    },
  ) {
    return this.availability.setRules(userId, body.rules);
  }

  @ApiBearerAuth()
  @Post('diagnosticians/me/availability/generate')
  generate(
    @CurrentUser('id') userId: string,
    @Body() body: { daysAhead?: number; garageId?: string },
  ) {
    return this.availability.generate(userId, body.daysAhead ?? 14, body.garageId);
  }

  @ApiBearerAuth()
  @Post('diagnosticians/me/availability/block')
  block(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: UserRole,
    @Body() body: { startAt: string; endAt: string },
  ) {
    return this.availability.block(userId, body, role);
  }

  @ApiBearerAuth()
  @Delete('diagnosticians/me/availability/:id')
  remove(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: UserRole,
    @Param('id') id: string,
  ) {
    return this.availability.removeSlot(userId, id, role);
  }
}
