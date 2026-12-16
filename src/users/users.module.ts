import { Module } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { UsersController } from './users.controller';

@Module({
  controllers: [UsersController],
  providers: [AuditService],
})
export class UsersModule {}
