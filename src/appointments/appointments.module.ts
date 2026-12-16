import { Module } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { AvailabilityModule } from '../availability/availability.module';
import { CatalogModule } from '../catalog/catalog.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AppointmentsController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';

@Module({
  imports: [CatalogModule, AvailabilityModule, NotificationsModule],
  controllers: [AppointmentsController],
  providers: [AppointmentsService, AuditService],
  exports: [AppointmentsService],
})
export class AppointmentsModule {}
