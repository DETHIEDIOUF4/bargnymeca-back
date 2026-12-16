import { Module } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({
  imports: [NotificationsModule],
  controllers: [PaymentsController],
  providers: [PaymentsService, AuditService],
})
export class PaymentsModule {}
