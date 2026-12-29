import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  ForbiddenException,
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
  ApiProduces,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { OrderConfirmationOptionType } from '@prisma/client';
import { hasPermission } from '../../common/authorization/can-grant.js';
import { BypassTransform } from '../../common/decorators/bypass-transform.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CurrentBranch } from '../branches/decorators/current-branch.decorator.js';
import { ContactsService } from '../contacts/contacts.service.js';
import { documentFile } from '../documents/document-jobs.service.js';
import {
  ConfirmationDto,
  ConfirmationListDto,
  ConfirmationOptionDto,
  ConfirmationOptionListDto,
  ConfirmationQueryDto,
  ConfirmDto,
  CreateConfirmationOptionDto,
  DeliveryInfoDto,
  SaveConfirmationDto,
  UpdateConfirmationOptionDto,
} from './dto/confirmation.dto.js';
import {
  ApproveOrderDto,
  BookOrderPaymentDto,
  CartDto,
  OrderActionDto,
  OrderDetailDto,
  OrderItemInputDto,
  OrderListDto,
  OrderQueryDto,
  ReceiveOrderPaymentDto,
  ReserveOrderDto,
  UpdateOrderDto,
  UpdateOrderItemDto,
  WishlistDto,
} from './dto/order.dto.js';
import { Carts } from './services/carts.service.js';
import { OrderApproval } from './services/order-approval.service.js';
import { OrderConfirmations } from './services/order-confirmations.service.js';
import { OrderInvoice } from './services/order-invoice.service.js';
import { OrderPayments } from './services/order-payments.service.js';
import { OrderWebhooks } from './services/order-webhooks.service.js';
import { OrdersService } from './services/orders.service.js';

const NOT_FOUND = { description: 'No such order.' };
const TOO_LATE = { description: 'The status does not allow it.' };

@ApiTags('Orders')
@ApiBearerAuth()
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly approval: OrderApproval,
    private readonly payments: OrderPayments,
    private readonly invoices: OrderInvoice,
  ) {}

  @Get()
  @RequirePermissions('orders:read')
  @ApiOperation({
    summary: 'Online and phone orders, newest first',
    description:
      'Orders belong to no branch until approved, so you see all. branchId: goods set aside or sold there.',
  })
  @ApiOkResponse({ type: OrderListDto })
  list(@CurrentBranch() scope: BranchScope, @Query() query: OrderQueryDto) {
    return this.orders.list(scope, query);
  }

  @Get(':id')
  @RequirePermissions('orders:read')
  @ApiOperation({ summary: 'One order with its payments and history' })
  @ApiOkResponse({ type: OrderDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.findById(id);
  }

  @Get(':id/invoice')
  @RequirePermissions('orders:read')
  @BypassTransform()
  @ApiOperation({ summary: 'The order as a PDF' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @ApiNotFoundResponse(NOT_FOUND)
  async invoice(@Param('id', ParseUUIDPipe) id: string) {
    const row = await this.orders.load(id);
    return documentFile(await this.invoices.render(row), 'pdf');
  }

  @Patch(':id')
  @RequirePermissions('orders:read', 'orders:write')
  @ApiOperation({
    summary: 'Change the recipient, address, delivery charge or notes',
    description: 'Once approved, only the notes.',
  })
  @ApiOkResponse({ type: OrderDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(TOO_LATE)
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateOrderDto) {
    return this.orders.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('orders:delete')
  @ApiOperation({ summary: 'Delete an order no money was received for' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'It has money or sales.' })
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.orders.remove(id);
  }

  @Post(':id/items')
  @IdempotentRoute()
  @RequirePermissions('orders:read', 'orders:write')
  @ApiOperation({ summary: "Add a line at today's price, until approved" })
  @ApiCreatedResponse({ type: OrderDetailDto })
  @ApiConflictResponse(TOO_LATE)
  addItem(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OrderItemInputDto,
  ) {
    return this.orders.addItem(id, dto);
  }

  @Patch(':id/items/:itemId')
  @RequirePermissions('orders:read', 'orders:write')
  @ApiOperation({
    summary: "Change a line's variant, quantity, price, care plan or gift",
    description:
      "Another variant gets today's price; otherwise the price stays. Sending unitPrice or unitDiscount also needs orders:price.",
  })
  @ApiOkResponse({ type: OrderDetailDto })
  @ApiConflictResponse(TOO_LATE)
  updateItem(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: UpdateOrderItemDto,
  ) {
    if (
      (dto.unitPrice !== undefined || dto.unitDiscount !== undefined) &&
      !hasPermission(user, 'orders:price')
    ) {
      throw new ForbiddenException('Changing a price needs orders:price.');
    }
    return this.orders.updateItem(id, itemId, dto);
  }

  @Delete(':id/items/:itemId')
  @RequirePermissions('orders:read', 'orders:write')
  @ApiOperation({ summary: 'Remove a line; an order keeps at least one' })
  @ApiOkResponse({ type: OrderDetailDto })
  @ApiConflictResponse(TOO_LATE)
  removeItem(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.orders.removeItem(id, itemId);
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermissions('orders:read', 'orders:status')
  @ApiOperation({
    summary: 'Confirm, hold, resume, cancel, or move the delivery on',
    description:
      'An order that became a sale can be cancelled only after its sales are deleted, and returned only after its goods came back with a sale return.',
  })
  @ApiOkResponse({ type: OrderDetailDto })
  @ApiConflictResponse(TOO_LATE)
  status(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OrderActionDto,
  ) {
    return this.orders.act(user, scope, id, dto);
  }

  @Put(':id/reservation')
  @RequirePermissions('orders:read', 'orders:status')
  @ApiOperation({
    summary: "Set the goods aside in a branch's stock, or release them",
  })
  @ApiOkResponse({ type: OrderDetailDto })
  @ApiConflictResponse({ description: 'Too few in stock, or too late.' })
  reserve(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReserveOrderDto,
  ) {
    return this.orders.reserveIn(scope, id, dto.branchId ?? null);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @IdempotentRoute()
  @RequirePermissions('orders:read', 'orders:approve', 'sales:write')
  @ApiOperation({
    summary: 'Choose the units: the order becomes a sale',
    description:
      'Send {} to take the oldest units of the branch the order is set aside in. One sale per branch the units leave from. Money already received becomes payments of the sales (needs payments:receive).',
  })
  @ApiOkResponse({ type: OrderDetailDto })
  @ApiBadRequestResponse({ description: 'Units missing or wrong.' })
  @ApiConflictResponse({ description: 'Not in stock, or too late.' })
  approve(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveOrderDto,
  ) {
    return this.approval.approve(user, scope, id, dto);
  }

  @Post(':id/payments')
  @IdempotentRoute({ required: true })
  @RequirePermissions('orders:read', 'orders:receive')
  @ApiOperation({
    summary: 'Note money received before approval, at most what is due',
    description:
      'It reaches the accounts when the order is approved. After that, take money on the sale.',
  })
  @ApiCreatedResponse({ type: OrderDetailDto })
  @ApiBadRequestResponse({ description: 'More than is due.' })
  receive(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReceiveOrderPaymentDto,
  ) {
    return this.payments.receive(user, id, dto);
  }

  @Post(':id/payments/check')
  @HttpCode(200)
  @RequirePermissions('orders:read', 'orders:write')
  @ApiOperation({ summary: 'Ask SSLCommerz and bKash about open payments' })
  @ApiOkResponse({ type: OrderDetailDto })
  recheck(@Param('id', ParseUUIDPipe) id: string) {
    return this.payments.recheck(id);
  }

  @Post(':id/payments/:paymentId/refund')
  @HttpCode(200)
  @RequirePermissions('orders:read', 'orders:receive')
  @ApiOperation({
    summary: 'Note that a payment was given back',
    description: "Sends no money: refund it by hand or in the gateway's panel.",
  })
  @ApiOkResponse({ type: OrderDetailDto })
  @ApiConflictResponse({ description: 'Booked on a sale, or not received.' })
  refund(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ) {
    return this.payments.refund(id, paymentId);
  }

  @Post(':id/payments/:paymentId/book')
  @HttpCode(200)
  @RequirePermissions('orders:read', 'orders:receive', 'payments:receive')
  @ApiOperation({
    summary: 'Book money that came in after approval on the sale',
  })
  @ApiOkResponse({ type: OrderDetailDto })
  @ApiConflictResponse({ description: 'Already booked, or no such due.' })
  book(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() dto: BookOrderPaymentDto,
  ) {
    return this.payments.book(user, scope, id, paymentId, dto);
  }
}

@ApiTags('Webhooks')
@Public()
@SkipThrottle()
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: OrderWebhooks) {}

  @Post('sslcommerz')
  @HttpCode(200)
  @ApiOperation({ summary: "SSLCommerz's payment notification (IPN)" })
  async sslcommerz(@Body() body: unknown) {
    if (typeof body === 'object' && body !== null) {
      await this.webhooks.sslcommerz(body as Record<string, unknown>);
    }
    return { received: true };
  }
}

@ApiTags('Orders')
@ApiBearerAuth()
@Controller('order-confirmations')
export class OrderConfirmationsController {
  constructor(private readonly confirmations: OrderConfirmations) {}

  @Get()
  @RequirePermissions('order_confirmations:read')
  @ApiOperation({ summary: 'Orders taken by phone or social media' })
  @ApiOkResponse({ type: ConfirmationListDto })
  list(@Query() query: ConfirmationQueryDto) {
    return this.confirmations.list(query);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('order_confirmations:read', 'order_confirmations:write')
  @ApiOperation({
    summary: 'Record one: raises a confirmed cash-on-delivery order',
  })
  @ApiCreatedResponse({ type: ConfirmationDto })
  create(@CurrentUser() user: RequestUser, @Body() dto: SaveConfirmationDto) {
    return this.confirmations.create(user, dto);
  }

  @Get(':id')
  @RequirePermissions('order_confirmations:read')
  @ApiOperation({ summary: 'One order confirmation' })
  @ApiOkResponse({ type: ConfirmationDto })
  @ApiNotFoundResponse()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.confirmations.findById(id);
  }

  @Put(':id')
  @RequirePermissions('order_confirmations:read', 'order_confirmations:write')
  @ApiOperation({
    summary: 'Save the whole form',
    description:
      'The customer, address, lines, charges and advance reach the order while it is still Confirmed, and are left alone after that.',
  })
  @ApiOkResponse({ type: ConfirmationDto })
  update(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveConfirmationDto,
  ) {
    return this.confirmations.update(user, id, dto);
  }

  @Patch(':id/confirm')
  @RequirePermissions('order_confirmations:read', 'order_confirmations:write')
  @ApiOperation({ summary: 'The customer said yes on the phone' })
  @ApiOkResponse({ type: ConfirmationDto })
  confirm(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ConfirmDto) {
    return this.confirmations.confirm(id, dto.confirmationDate);
  }

  @Patch(':id/delivery')
  @RequirePermissions('order_confirmations:read', 'order_confirmations:write')
  @ApiOperation({ summary: 'Courier, delivery status and tracking' })
  @ApiOkResponse({ type: ConfirmationDto })
  delivery(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeliveryInfoDto,
  ) {
    return this.confirmations.delivery(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('order_confirmations:delete')
  @ApiOperation({ summary: 'Delete it; the order it raised stays' })
  @ApiNoContentResponse()
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.confirmations.remove(id);
  }
}

@ApiTags('Orders')
@ApiBearerAuth()
@Controller('order-confirmation-options')
export class OrderConfirmationOptionsController {
  constructor(private readonly confirmations: OrderConfirmations) {}

  @Get()
  @RequirePermissions('order_confirmations:read')
  @ApiOperation({
    summary: 'Advance media, delivery statuses and couriers, disabled included',
  })
  @ApiQuery({
    name: 'type',
    required: false,
    enum: OrderConfirmationOptionType,
    enumName: 'OrderConfirmationOptionType',
  })
  @ApiOkResponse({ type: ConfirmationOptionListDto })
  async list(
    @Query(
      'type',
      new ParseEnumPipe(OrderConfirmationOptionType, { optional: true }),
    )
    type?: OrderConfirmationOptionType,
  ) {
    return { items: await this.confirmations.options(type) };
  }

  @Post()
  @RequirePermissions('order_confirmations:write')
  @ApiOperation({ summary: 'Add an option' })
  @ApiCreatedResponse({ type: ConfirmationOptionDto })
  @ApiConflictResponse({ description: 'The name is taken.' })
  create(@Body() dto: CreateConfirmationOptionDto) {
    return this.confirmations.createOption(dto);
  }

  @Patch(':id')
  @RequirePermissions('order_confirmations:write')
  @ApiOperation({ summary: 'Rename, recolour, reorder or disable an option' })
  @ApiOkResponse({ type: ConfirmationOptionDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateConfirmationOptionDto,
  ) {
    return this.confirmations.updateOption(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('order_confirmations:delete')
  @ApiOperation({ summary: 'Delete an option no order uses' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'In use; disable it.' })
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.confirmations.removeOption(id);
  }
}

/** The online customer's tabs on the contact page. */
@ApiTags('Contacts')
@ApiBearerAuth()
@Controller('contacts/:id')
export class ContactOrdersController {
  constructor(
    private readonly contacts: ContactsService,
    private readonly orders: OrdersService,
    private readonly carts: Carts,
  ) {}

  @Get('orders')
  @RequirePermissions('online_customers:read')
  @ApiOperation({ summary: "The contact's online and phone orders" })
  @ApiOkResponse({ type: OrderListDto })
  async list(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: OrderQueryDto,
  ) {
    await this.contacts.get(id);
    query.customerId = id;
    return this.orders.list(scope, query);
  }

  @Get('cart')
  @RequirePermissions('online_customers:read')
  @ApiOperation({ summary: 'What is in their storefront cart' })
  @ApiOkResponse({ type: CartDto })
  async cart(@Param('id', ParseUUIDPipe) id: string) {
    await this.contacts.get(id);
    return { items: await this.carts.cart(await this.carts.accountsOf(id)) };
  }

  @Get('wishlist')
  @RequirePermissions('online_customers:read')
  @ApiOperation({ summary: 'Their storefront wishlist' })
  @ApiOkResponse({ type: WishlistDto })
  async wishlist(@Param('id', ParseUUIDPipe) id: string) {
    await this.contacts.get(id);
    return {
      items: await this.carts.wishlist(await this.carts.accountsOf(id)),
    };
  }
}
