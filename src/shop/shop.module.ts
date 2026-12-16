import { Module } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { ShopController } from './shop.controller';
import { ShopService } from './shop.service';

@Module({
  imports: [NotificationsModule],
  controllers: [ShopController],
  providers: [ShopService, AuditService],
})
export class ShopModule {}
