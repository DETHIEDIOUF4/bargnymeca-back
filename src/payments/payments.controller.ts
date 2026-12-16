import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PaymentStatus, UserRole } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { PaginationDto } from '../common/dto/pagination.dto';
import { PaymentsService } from './payments.service';

@ApiTags('payments')
@ApiBearerAuth()
@Controller()
export class PaymentsController {
  constructor(private payments: PaymentsService) {}

  @Public()
  @Get('payments/guest/:id')
  guestOne(@Param('id') id: string, @Query('deviceId') deviceId: string) {
    return this.payments.getByDevice(id, deviceId);
  }

  @Public()
  @Post('payments/guest/:id/declare')
  guestDeclare(
    @Param('id') id: string,
    @Body() body: { deviceId: string; transactionReference?: string },
  ) {
    return this.payments.declareByDevice(id, body.deviceId, body);
  }

  @Get('payments/:id')
  one(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: UserRole,
    @Param('id') id: string,
  ) {
    return this.payments.getOne(userId, id, role);
  }

  @Post('payments/:id/declare')
  declare(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: UserRole,
    @Param('id') id: string,
    @Body() body: { transactionReference?: string },
  ) {
    return this.payments.declare(userId, id, body, role);
  }

  @Post('payments/:id/proof')
  proof(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: UserRole,
    @Param('id') id: string,
    @Body('proofUrl') proofUrl: string,
  ) {
    return this.payments.proof(userId, id, proofUrl, role);
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/payments')
  list(@Query() query: PaginationDto, @Query('status') status?: PaymentStatus) {
    return this.payments.list({ ...query, status });
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post('admin/payments/:id/link')
  link(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
    @Body('paymentLink') paymentLink: string,
  ) {
    return this.payments.setLink(adminId, id, paymentLink);
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch('admin/payments/:id/verify')
  verify(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
    @Body('transactionReference') transactionReference?: string,
  ) {
    return this.payments.verify(adminId, id, transactionReference);
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch('admin/payments/:id/reject')
  reject(@CurrentUser('id') adminId: string, @Param('id') id: string) {
    return this.payments.reject(adminId, id);
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch('admin/payments/:id/refund-status')
  refund(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
    @Body('status') status: 'REFUND_PENDING' | 'REFUNDED',
  ) {
    return this.payments.refundStatus(adminId, id, status);
  }
}
