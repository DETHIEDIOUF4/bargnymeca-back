import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { imageUpload, uploadToCloudinary } from '../common/upload';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InterventionType, UserRole } from '@prisma/client';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PaginationDto } from '../common/dto/pagination.dto';
import { CatalogService } from './catalog.service';

@ApiTags('catalog')
@Controller()
export class CatalogController {
  constructor(private catalog: CatalogService) {}

  @Public()
  @Header('Cache-Control', 'public, max-age=30, stale-while-revalidate=120')
  @Get('zones')
  zones() {
    return this.catalog.zones();
  }

  @Public()
  @Get('zones/:id')
  zone(@Param('id') id: string) {
    return this.catalog.zone(id);
  }

  @Public()
  @Header('Cache-Control', 'public, max-age=30, stale-while-revalidate=120')
  @Get('garages')
  garages() {
    return this.catalog.garages();
  }

  @Public()
  @Header('Cache-Control', 'public, max-age=30, stale-while-revalidate=120')
  @Get('diagnostic-services')
  services() {
    return this.catalog.services();
  }

  @Public()
  @Get('diagnostic-services/:id')
  service(@Param('id') id: string) {
    return this.catalog.service(id);
  }

  @Public()
  @Get('pricing')
  pricing(
    @Query('serviceId') serviceId?: string,
    @Query('zoneId') zoneId?: string,
    @Query('interventionType') interventionType?: InterventionType,
  ) {
    if (serviceId && zoneId && interventionType) {
      return this.catalog.quotePrice({ serviceId, zoneId, interventionType });
    }
    return this.catalog.pricing();
  }

  @Public()
  @Header('Cache-Control', 'public, max-age=30, stale-while-revalidate=120')
  @Get('categories')
  categories() {
    return this.catalog.categories();
  }

  @Public()
  @Header('Cache-Control', 'public, max-age=30, stale-while-revalidate=120')
  @Get('products')
  products(
    @Query() query: PaginationDto,
    @Query('category') category?: string,
    @Query('brand') brand?: string,
    @Query('q') q?: string,
    @Query('sort') sort?: string,
    @Query('availability') availability?: string,
    @Query('vehicleBrand') vehicleBrand?: string,
    @Query('vehicleModel') vehicleModel?: string,
  ) {
    return this.catalog.products({
      ...query,
      category,
      brand,
      q,
      sort,
      availability,
      vehicleBrand,
      vehicleModel,
    });
  }

  @Public()
  @Get('products/search')
  search(@Query() query: PaginationDto, @Query('q') q?: string) {
    return this.catalog.products({ ...query, q });
  }

  @Public()
  @Get('products/:slug')
  product(@Param('slug') slug: string, @CurrentUser('role') role?: UserRole) {
    return this.catalog.product(slug, role);
  }

  @Public()
  @Get('products/:id/compatibilities')
  async compat(@Param('id') id: string) {
    const product = await this.catalog.product(id);
    return (product as { compatibilities?: unknown }).compatibilities ?? [];
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post('admin/zones')
  createZone(@Body() body: { name: string; code: string; description?: string; extraFee?: number }) {
    return this.catalog.createZone(body);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch('admin/zones/:id')
  updateZone(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.catalog.updateZone(id, body);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Delete('admin/zones/:id')
  disableZone(@Param('id') id: string) {
    return this.catalog.disableZone(id);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post('admin/garages')
  createGarage(@Body() body: { name: string; address: string; zoneId: string; phone?: string }) {
    return this.catalog.createGarage(body);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch('admin/garages/:id')
  updateGarage(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.catalog.updateGarage(id, body);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post('admin/diagnostic-services')
  createService(
    @Body()
    body: {
      name: string;
      description: string;
      durationMinutes: number;
      imageUrl?: string;
    },
  ) {
    return this.catalog.createService(body);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch('admin/diagnostic-services/:id')
  updateService(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.catalog.updateService(id, body);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post('admin/pricing')
  createPrice(
    @Body()
    body: {
      zoneId: string;
      serviceId: string;
      interventionType: InterventionType;
      price: number;
    },
  ) {
    return this.catalog.createPrice(body);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch('admin/pricing/:id')
  updatePrice(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.catalog.updatePrice(id, body);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STOCK_MANAGER)
  @Get('admin/products')
  adminProducts(@Query() query: PaginationDto) {
    return this.catalog.products({ ...query, limit: query.limit || 50 }, true);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STOCK_MANAGER)
  @Get('admin/products/:id')
  adminProduct(@Param('id') id: string) {
    return this.catalog.adminProduct(id);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STOCK_MANAGER)
  @Post('admin/uploads')
  @UseInterceptors(FileInterceptor('file', imageUpload))
  async upload(@UploadedFile() file: { buffer?: Buffer }) {
    const url = await uploadToCloudinary(file);
    return { url };
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STOCK_MANAGER)
  @Post('admin/products')
  createProduct(@Body() body: Parameters<CatalogService['createProduct']>[0]) {
    return this.catalog.createProduct(body);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STOCK_MANAGER)
  @Patch('admin/products/:id')
  updateProduct(@Param('id') id: string, @Body() body: Parameters<CatalogService['updateProduct']>[1]) {
    return this.catalog.updateProduct(id, body);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STOCK_MANAGER)
  @Delete('admin/products/:id')
  disableProduct(@Param('id') id: string) {
    return this.catalog.disableProduct(id);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STOCK_MANAGER)
  @Post('admin/products/:id/images')
  @UseInterceptors(FileInterceptor('file', imageUpload))
  async addImage(
    @Param('id') id: string,
    @UploadedFile() file: { buffer?: Buffer },
    @Body() body: { imageUrl?: string; isPrimary?: boolean },
  ) {
    const imageUrl = file?.buffer?.length ? await uploadToCloudinary(file) : body.imageUrl;
    if (!imageUrl) {
      throw new BadRequestException('Image requise');
    }
    return this.catalog.addImage(id, imageUrl, body.isPrimary === true || String(body.isPrimary) === 'true');
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STOCK_MANAGER)
  @Delete('admin/products/:id/images/:imageId')
  removeImage(@Param('imageId') imageId: string) {
    return this.catalog.removeImage(imageId);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STOCK_MANAGER)
  @Post('admin/products/:id/stock')
  stock(
    @Param('id') id: string,
    @Body() body: { quantity: number; reason: string },
    @CurrentUser('id') userId: string,
  ) {
    return this.catalog.adjustStock(id, body.quantity, body.reason, userId);
  }
}
