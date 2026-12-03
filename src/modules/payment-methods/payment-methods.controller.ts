import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import {
  PublicImageUpload,
  publicImagePipe,
} from '../../infrastructure/images/image-upload.decorator.js';
import type { FileToUpload } from '../../infrastructure/minio/minio.service.js';
import {
  CreatePaymentMethodDto,
  PaymentMethodDto,
  PaymentMethodListDto,
  PaymentMethodListQueryDto,
  UpdatePaymentMethodDto,
} from './dto/payment-method.dto.js';
import { PaymentMethodsService } from './payment-methods.service.js';

const ID_PARAM = { name: 'id', description: 'Payment method ID' };

@ApiTags('Payment methods')
@ApiBearerAuth()
@Controller('payment-methods')
export class PaymentMethodsController {
  constructor(private readonly methods: PaymentMethodsService) {}

  @Get()
  @RequirePermissions('payment_methods:read')
  @ApiOperation({
    summary: 'List payment methods',
    description:
      'Cash first, then by name. Search matches the name, account number and director. To pick one at the till, use GET /lookups/payment-methods, which needs no permission.',
  })
  @ApiOkResponse({ type: PaymentMethodListDto })
  list(@Query() query: PaymentMethodListQueryDto) {
    return this.methods.list(query);
  }

  @Get(':id')
  @RequirePermissions('payment_methods:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Get one payment method' })
  @ApiOkResponse({ type: PaymentMethodDto })
  @ApiNotFoundResponse({ description: 'No payment method with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.methods.findById(id);
  }

  @Post()
  @RequirePermissions('payment_methods:write')
  @ApiOperation({ summary: 'Add a payment method' })
  @ApiCreatedResponse({ type: PaymentMethodDto })
  @ApiBadRequestResponse({
    description:
      'Invalid fields, a director ID that is not a director, or an unknown branch.',
  })
  @ApiConflictResponse({ description: 'The name is taken.' })
  create(@Body() dto: CreatePaymentMethodDto) {
    return this.methods.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('payment_methods:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Edit a payment method',
    description:
      'Send only what changes; branchIds replaces the list ([] = every branch).',
  })
  @ApiOkResponse({ type: PaymentMethodDto })
  @ApiBadRequestResponse({
    description:
      'Invalid fields, a director ID that is not a director, or an unknown branch.',
  })
  @ApiNotFoundResponse({ description: 'No payment method with this ID.' })
  @ApiConflictResponse({ description: 'The name is taken.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePaymentMethodDto,
  ) {
    return this.methods.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('payment_methods:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Delete a payment method',
    description:
      'Only while no payment uses it; otherwise deactivate it (isActive: false).',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: 'No payment method with this ID.' })
  @ApiConflictResponse({ description: 'Payments use it.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.methods.remove(id);
  }

  @Put(':id/logo')
  @RequirePermissions('payment_methods:write')
  @ApiParam(ID_PARAM)
  @PublicImageUpload('The logo')
  @ApiOperation({
    summary: 'Set the logo',
    description:
      'Replaces the previous one; shrunk to 256px and served publicly.',
  })
  @ApiOkResponse({ type: PaymentMethodDto })
  @ApiNotFoundResponse({ description: 'No payment method with this ID.' })
  setLogo(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.methods.setLogo(id, file.buffer);
  }

  @Delete(':id/logo')
  @RequirePermissions('payment_methods:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Remove the logo' })
  @ApiOkResponse({ type: PaymentMethodDto })
  @ApiNotFoundResponse({ description: 'No payment method with this ID.' })
  removeLogo(@Param('id', ParseUUIDPipe) id: string) {
    return this.methods.setLogo(id, null);
  }
}
