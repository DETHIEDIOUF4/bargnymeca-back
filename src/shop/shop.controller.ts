import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DeliveryType, OrderStatus, UserRole } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { PaginationDto } from '../common/dto/pagination.dto';
import { ShopService } from './shop.service';

@ApiTags('shop')
@ApiBearerAuth()
@Controller()
export class ShopController {
  constructor(private shop: ShopService) {}

  @Get('cart')
  cart(@CurrentUser('id') userId: string) {
    return this.shop.getCart(userId);
  }

  @Post('cart/items')
  add(
    @CurrentUser('id') userId: string,
    @Body() body: { productId: string; quantity?: number },
  ) {
    return this.shop.addItem(userId, body.productId, body.quantity ?? 1);
  }

  @Patch('cart/items/:id')
  update(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body('quantity') quantity: number,
  ) {
    return this.shop.updateItem(userId, id, quantity);
  }

  @Delete('cart/items/:id')
  remove(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.shop.removeItem(userId, id);
  }

  @Post('orders')
  checkout(
    @CurrentUser('id') userId: string,
    @Body()
    body: {
      deliveryType: DeliveryType;
      deliveryAddress?: string;
      comment?: string;
    },
  ) {
    return this.shop.checkout(userId, body);
  }

  @Get('orders/me')
  mine(@CurrentUser('id') userId: string) {
    return this.shop.myOrders(userId);
  }

  @Get('orders/:id')
  one(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.shop.getOrder(userId, id);
  }

  @Post('orders/:id/accept-quote')
  accept(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.shop.acceptQuote(userId, id);
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STOCK_MANAGER)
  @Get('admin/orders')
  adminList(@Query() query: PaginationDto, @Query('status') status?: OrderStatus) {
    return this.shop.adminOrders({ ...query, status });
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STOCK_MANAGER)
  @Get('admin/orders/:id')
  adminOne(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.shop.getOrder(userId, id, true);
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STOCK_MANAGER)
  @Patch('admin/orders/:id/status')
  status(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
    @Body('status') status: OrderStatus,
  ) {
    return this.shop.setStatus(adminId, id, status);
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post('admin/orders/:id/quote')
  quote(
    @CurrentUser('id') adminId: string,
    @Param('id') id: string,
    @Body() body: { description: string; totalAmount: number; validDays?: number },
  ) {
    return this.shop.createQuote(adminId, id, body);
  }
}
