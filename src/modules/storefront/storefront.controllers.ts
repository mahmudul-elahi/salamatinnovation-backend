import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Logger,
  Param,
  ParseEnumPipe,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Redirect,
  UploadedFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiExcludeController,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import {
  OrderPaymentMethod,
  OrderPaymentState,
  OrderStatus,
  SocialProvider,
} from '@prisma/client';
import { BypassTransform } from '../../common/decorators/bypass-transform.decorator.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { ShopPaginationDto } from '../../common/pagination/pagination.dto.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  PublicImageUpload,
  publicImagePipe,
} from '../../infrastructure/images/image-upload.decorator.js';
import { CreateProductVerificationDto } from '../after-sales/dto/after-sales.dto.js';
import { ProductVerificationsService } from '../after-sales/services/product-verifications.service.js';
import { WarrantyRequestsService } from '../after-sales/services/warranty-requests.service.js';
import { AUTH_THROTTLE } from '../auth/auth.constants.js';
import {
  ContactAddressDto,
  ContactAddressInputDto,
  UpdateContactAddressDto,
} from '../contacts/dto/contact-details.dto.js';
import { documentFile } from '../documents/document-jobs.service.js';
import { GeoService } from '../geo/geo.service.js';
import { CartDto, WishlistDto } from '../orders/dto/order.dto.js';
import { text } from '../orders/gateways/gateway.js';
import { STATUS_LABELS } from '../orders/order-status.js';
import { Carts } from '../orders/services/carts.service.js';
import { OrderAccess } from '../orders/services/order-access.service.js';
import { OrderInvoice } from '../orders/services/order-invoice.service.js';
import { OrderPayments } from '../orders/services/order-payments.service.js';
import { ORDERS_SETTINGS } from '../settings/definitions/orders.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import { CurrentCustomer, type Customer, CustomerGuard } from './customer.js';
import { CustomerAccounts } from './customer-accounts.service.js';
import { CustomerSessions } from './customer-sessions.service.js';
import { Shop } from './shop.service.js';
import {
  AddressListDto,
  AreaListDto,
  CartItemInputDto,
  CartQuoteDto,
  ChangeCustomerPasswordDto,
  CheckoutDto,
  ConfirmEmailDto,
  ConfirmPhoneDto,
  CustomerDashboardDto,
  CustomerOrderDto,
  CustomerOrderListDto,
  DistrictListDto,
  ForgotDto,
  FormReceivedDto,
  GuestOrderDto,
  GuestPayDto,
  CustomerLoginDto,
  MessageDto,
  OrderOptionsDto,
  OrderTrackingDto,
  PaymentUrlDto,
  PayOrderDto,
  PhoneCodeDto,
  PlacedOrderDto,
  CustomerProfileDto,
  PublicWarrantyRequestDto,
  QuoteDto,
  QuoteResultDto,
  RegisterDto,
  ResetDto,
  SelectCartDto,
  SignedInDto,
  SocialAccountListDto,
  SocialLoginDto,
  SocialTokenDto,
  TokenQueryDto,
  UpdateCartItemDto,
  UpdateProfileDto,
  VerificationSearchDto,
  VerifiedProductListDto,
} from './storefront.dto.js';
import { PUBLIC_THROTTLE } from './storefront.constants.js';

/** "google" in the path. */
const ProviderPipe = {
  transform: (value: string) =>
    new ParseEnumPipe(SocialProvider).transform(value.toUpperCase(), {
      type: 'param',
    }),
};

@ApiTags('Storefront')
@Public()
@Throttle(AUTH_THROTTLE)
@Controller('storefront/auth')
export class CustomerAuthController {
  constructor(private readonly accounts: CustomerAccounts) {}

  @Post('register')
  @ApiOperation({ summary: 'Open a customer account and sign in' })
  @ApiCreatedResponse({ type: SignedInDto })
  @ApiConflictResponse({ description: 'The email or phone number is taken.' })
  register(@Body() dto: RegisterDto) {
    return this.accounts.register(dto);
  }

  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign in with email or phone number' })
  @ApiOkResponse({ type: SignedInDto })
  @ApiUnauthorizedResponse()
  login(@Body() dto: CustomerLoginDto) {
    return this.accounts.login(dto);
  }

  @Post('social/:provider')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign in with Google, Facebook or Apple' })
  @ApiOkResponse({ type: SignedInDto })
  @ApiUnauthorizedResponse()
  social(
    @Param('provider', ProviderPipe) provider: SocialProvider,
    @Body() dto: SocialLoginDto,
  ) {
    return this.accounts.socialLogin(provider, dto);
  }

  @Post('forgot-password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Email a code to reset the password' })
  @ApiOkResponse({ type: MessageDto })
  async forgot(@Body() dto: ForgotDto) {
    return { message: await this.accounts.forgot(dto.email) };
  }

  @Post('reset-password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Set a new password with the code, and sign in' })
  @ApiOkResponse({ type: SignedInDto })
  @ApiBadRequestResponse({ description: 'Wrong or expired code.' })
  reset(@Body() dto: ResetDto) {
    return this.accounts.reset(dto);
  }
}

@ApiTags('Storefront')
@ApiBearerAuth()
@Public()
@UseGuards(CustomerGuard)
@Controller('storefront/me')
export class CustomerController {
  constructor(
    private readonly accounts: CustomerAccounts,
    private readonly sessions: CustomerSessions,
    private readonly shop: Shop,
    private readonly carts: Carts,
    private readonly payments: OrderPayments,
    private readonly invoices: OrderInvoice,
  ) {}

  @Get()
  @ApiOperation({ summary: 'My profile' })
  @ApiOkResponse({ type: CustomerProfileDto })
  me(@CurrentCustomer() customer: Customer) {
    return this.accounts.profile(customer);
  }

  @Patch()
  @ApiOperation({ summary: 'Change my profile' })
  @ApiOkResponse({ type: CustomerProfileDto })
  @ApiConflictResponse({ description: 'The phone number is taken.' })
  update(@CurrentCustomer() customer: Customer, @Body() dto: UpdateProfileDto) {
    return this.accounts.update(customer, dto);
  }

  @Put('photo')
  @PublicImageUpload('My photo')
  @ApiOperation({ summary: 'Set my photo' })
  @ApiOkResponse({ type: CustomerProfileDto })
  setPhoto(
    @CurrentCustomer() customer: Customer,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.accounts.setPhoto(customer, file.buffer);
  }

  @Delete('photo')
  @ApiOperation({ summary: 'Remove my photo' })
  @ApiOkResponse({ type: CustomerProfileDto })
  removePhoto(@CurrentCustomer() customer: Customer) {
    return this.accounts.setPhoto(customer, null);
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'The account page in one request' })
  @ApiOkResponse({ type: CustomerDashboardDto })
  dashboard(@CurrentCustomer() customer: Customer) {
    return this.shop.dashboard(customer);
  }

  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Sign out' })
  @ApiNoContentResponse()
  logout(@CurrentCustomer() customer: Customer): Promise<void> {
    return this.sessions.close(customer.sessionId);
  }

  @Post('password')
  @HttpCode(204)
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({ summary: 'Change my password; signs out other devices' })
  @ApiNoContentResponse()
  password(
    @CurrentCustomer() customer: Customer,
    @Body() dto: ChangeCustomerPasswordDto,
  ): Promise<void> {
    return this.accounts.changePassword(customer, dto);
  }

  @Post('email')
  @HttpCode(200)
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({ summary: 'Send a code to my email, or to a new one' })
  @ApiOkResponse({ type: MessageDto })
  async sendEmailCode(
    @CurrentCustomer() customer: Customer,
    @Body() dto: ForgotDto,
  ) {
    return {
      message: await this.accounts.sendEmailCode(customer, dto.email),
    };
  }

  @Post('email/confirm')
  @HttpCode(200)
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({
    summary: 'Confirm the email with the code; it becomes mine',
    description: 'Guest orders placed with it then show up here.',
  })
  @ApiOkResponse({ type: CustomerProfileDto })
  confirmEmail(
    @CurrentCustomer() customer: Customer,
    @Body() dto: ConfirmEmailDto,
  ) {
    return this.accounts.confirmEmail(customer, dto);
  }

  @Post('phone')
  @HttpCode(200)
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({ summary: 'Text a code to my phone number, or to a new one' })
  @ApiOkResponse({ type: MessageDto })
  @ApiConflictResponse({ description: 'It is confirmed already.' })
  async sendPhoneCode(
    @CurrentCustomer() customer: Customer,
    @Body() dto: PhoneCodeDto,
  ) {
    return { message: await this.accounts.sendPhoneCode(customer, dto.phone) };
  }

  @Post('phone/confirm')
  @HttpCode(200)
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({
    summary: 'Confirm the phone number with the code; it becomes mine',
  })
  @ApiOkResponse({ type: CustomerProfileDto })
  @ApiBadRequestResponse({ description: 'Wrong or expired code.' })
  confirmPhone(
    @CurrentCustomer() customer: Customer,
    @Body() dto: ConfirmPhoneDto,
  ) {
    return this.accounts.confirmPhone(customer, dto);
  }

  // social accounts

  @Get('social-accounts')
  @ApiOperation({ summary: 'Connected Google, Facebook and Apple accounts' })
  @ApiOkResponse({ type: SocialAccountListDto })
  async socialAccounts(@CurrentCustomer() customer: Customer) {
    return { items: await this.accounts.socialAccounts(customer.id) };
  }

  @Post('social-accounts/:provider')
  @HttpCode(204)
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({ summary: 'Connect one, to sign in with it' })
  @ApiNoContentResponse()
  connect(
    @CurrentCustomer() customer: Customer,
    @Param('provider', ProviderPipe) provider: SocialProvider,
    @Body() dto: SocialTokenDto,
  ): Promise<void> {
    return this.accounts.connect(customer, provider, dto.token);
  }

  @Delete('social-accounts/:provider')
  @HttpCode(204)
  @ApiOperation({ summary: 'Disconnect one' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'There is no other way to sign in.' })
  disconnect(
    @CurrentCustomer() customer: Customer,
    @Param('provider', ProviderPipe) provider: SocialProvider,
  ): Promise<void> {
    return this.accounts.disconnect(customer, provider);
  }

  // addresses

  @Get('addresses')
  @ApiOperation({ summary: 'My addresses, the default first' })
  @ApiOkResponse({ type: AddressListDto })
  async addresses(@CurrentCustomer() customer: Customer) {
    return { items: await this.accounts.addresses(customer.id) };
  }

  @Post('addresses')
  @ApiOperation({ summary: 'Save an address; the first is the default' })
  @ApiCreatedResponse({ type: ContactAddressDto })
  addAddress(
    @CurrentCustomer() customer: Customer,
    @Body() dto: ContactAddressInputDto,
  ) {
    return this.accounts.addAddress(customer, dto);
  }

  @Patch('addresses/:id')
  @ApiOperation({ summary: 'Change an address, or make it the default' })
  @ApiOkResponse({ type: ContactAddressDto })
  updateAddress(
    @CurrentCustomer() customer: Customer,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateContactAddressDto,
  ) {
    return this.accounts.updateAddress(customer.id, id, dto);
  }

  @Delete('addresses/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete an address' })
  @ApiNoContentResponse()
  removeAddress(
    @CurrentCustomer() customer: Customer,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.accounts.removeAddress(customer.id, id);
  }

  // cart

  @Get('cart')
  @ApiOperation({ summary: "My cart at today's prices" })
  @ApiOkResponse({ type: CartDto })
  async cart(@CurrentCustomer() customer: Customer) {
    return { items: await this.carts.cart([customer.id]) };
  }

  @Post('cart')
  @ApiOperation({ summary: 'Add to my cart' })
  @ApiCreatedResponse({ type: CartDto })
  async addToCart(
    @CurrentCustomer() customer: Customer,
    @Body() dto: CartItemInputDto,
  ) {
    return { items: await this.shop.addToCart(customer.id, dto) };
  }

  @Patch('cart')
  @ApiOperation({ summary: 'Tick or untick everything' })
  @ApiOkResponse({ type: CartDto })
  async selectCart(
    @CurrentCustomer() customer: Customer,
    @Body() dto: SelectCartDto,
  ) {
    return { items: await this.shop.selectCart(customer.id, dto.isSelected) };
  }

  @Patch('cart/:id')
  @ApiOperation({ summary: 'Change the quantity, care plan, gift or tick' })
  @ApiOkResponse({ type: CartDto })
  async updateCartItem(
    @CurrentCustomer() customer: Customer,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCartItemDto,
  ) {
    return { items: await this.shop.updateCartItem(customer.id, id, dto) };
  }

  @Delete('cart/:id')
  @ApiOperation({ summary: 'Take an item out of my cart' })
  @ApiOkResponse({ type: CartDto })
  async removeFromCart(
    @CurrentCustomer() customer: Customer,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return { items: await this.shop.removeFromCart(customer.id, id) };
  }

  // wishlist

  @Post('cart/quote')
  @HttpCode(200)
  @ApiOperation({
    summary: 'What the ticked items cost with delivery and a coupon',
  })
  @ApiOkResponse({ type: QuoteResultDto })
  quoteCart(@CurrentCustomer() customer: Customer, @Body() dto: CartQuoteDto) {
    return this.shop.quoteCart(customer.id, dto);
  }

  @Get('wishlist')
  @ApiOperation({ summary: 'My wishlist' })
  @ApiOkResponse({ type: WishlistDto })
  async wishlist(@CurrentCustomer() customer: Customer) {
    return { items: await this.carts.wishlist([customer.id]) };
  }

  @Put('wishlist/:variantId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Add a variant to my wishlist' })
  @ApiNoContentResponse()
  addToWishlist(
    @CurrentCustomer() customer: Customer,
    @Param('variantId', ParseUUIDPipe) variantId: string,
  ): Promise<void> {
    return this.shop.addToWishlist(customer.id, variantId);
  }

  @Delete('wishlist/:variantId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Take a variant off my wishlist' })
  @ApiNoContentResponse()
  removeFromWishlist(
    @CurrentCustomer() customer: Customer,
    @Param('variantId', ParseUUIDPipe) variantId: string,
  ): Promise<void> {
    return this.shop.removeFromWishlist(customer.id, variantId);
  }

  // orders

  @Post('orders')
  @IdempotentRoute()
  @Throttle(PUBLIC_THROTTLE)
  @ApiOperation({ summary: 'Check out: orders the ticked cart items' })
  @ApiCreatedResponse({ type: PlacedOrderDto })
  @ApiBadRequestResponse({ description: 'Something cannot be ordered.' })
  checkout(@CurrentCustomer() customer: Customer, @Body() dto: CheckoutDto) {
    return this.shop.checkout(customer, dto);
  }

  @Get('orders')
  @ApiOperation({ summary: 'My orders, newest first' })
  @ApiOkResponse({ type: CustomerOrderListDto })
  orders(
    @CurrentCustomer() customer: Customer,
    @Query() query: ShopPaginationDto,
  ) {
    return this.shop.list(customer.id, query);
  }

  @Get('orders/:id')
  @ApiOperation({ summary: 'One order with its payments and progress' })
  @ApiOkResponse({ type: CustomerOrderDto })
  @ApiNotFoundResponse()
  async order(
    @CurrentCustomer() customer: Customer,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.shop.toDto(await this.shop.own(customer.id, id));
  }

  @Post('orders/:id/pay')
  @HttpCode(200)
  @Throttle(PUBLIC_THROTTLE)
  @ApiOperation({ summary: 'Pay what is due online' })
  @ApiOkResponse({ type: PaymentUrlDto })
  @ApiConflictResponse({ description: 'Paid, cancelled or returned.' })
  async pay(
    @CurrentCustomer() customer: Customer,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PayOrderDto,
  ) {
    const row = await this.shop.own(customer.id, id);
    return { paymentUrl: await this.payments.start(row, dto.paymentMethod) };
  }

  @Get('orders/:id/invoice')
  @BypassTransform()
  @ApiOperation({ summary: 'One of my orders as a PDF' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async invoice(
    @CurrentCustomer() customer: Customer,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const row = await this.shop.own(customer.id, id);
    return documentFile(await this.invoices.render(row), 'pdf');
  }
}

@ApiTags('Storefront')
@Public()
@Controller('storefront')
export class StorefrontController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoService,
    private readonly settings: SettingsService,
    private readonly accounts: CustomerAccounts,
    private readonly shop: Shop,
    private readonly payments: OrderPayments,
    private readonly invoices: OrderInvoice,
    private readonly warranty: WarrantyRequestsService,
    private readonly verifications: ProductVerificationsService,
  ) {}

  @Get('order-options')
  @ApiOperation({ summary: 'Ways to pay now, and the order statuses' })
  @ApiOkResponse({ type: OrderOptionsDto })
  async options() {
    return {
      paymentMethods: await this.payments.methods(),
      guestPhoneCodeRequired: (await this.settings.get(ORDERS_SETTINGS))
        .guestPhoneCodeRequired,
      statuses: Object.values(OrderStatus).map((status) => ({
        status,
        label: STATUS_LABELS[status],
      })),
    };
  }

  @Get('districts')
  @Header('Cache-Control', 'public, max-age=3600')
  @ApiOperation({ summary: 'Districts' })
  @ApiOkResponse({ type: DistrictListDto })
  async districts() {
    const rows = await this.geo.districts();
    return { items: rows.map(({ id, name }) => ({ id, name })) };
  }

  @Get('districts/:id/areas')
  @Header('Cache-Control', 'public, max-age=3600')
  @ApiOperation({ summary: 'Areas of a district' })
  @ApiOkResponse({ type: AreaListDto })
  async areas(@Param('id', ParseIntPipe) districtId: number) {
    const rows = await this.geo.areas();
    return {
      items: rows
        .filter((area) => area.districtId === districtId)
        .map(({ id, name, thana, postcode }) => ({
          id,
          name,
          thana,
          postcode,
        })),
    };
  }

  @Post('quote')
  @HttpCode(200)
  @ApiOperation({ summary: 'What products cost, delivered' })
  @ApiOkResponse({ type: QuoteResultDto })
  quote(@Body() dto: QuoteDto) {
    return this.shop.quote(dto);
  }

  @Post('guest-phone')
  @HttpCode(200)
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({ summary: 'Text a code to the phone number of a guest' })
  @ApiOkResponse({ type: MessageDto })
  async sendGuestCode(@Body() dto: PhoneCodeDto) {
    return { message: await this.accounts.sendGuestCode(dto.phone) };
  }

  @Post('guest-phone/confirm')
  @HttpCode(200)
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({
    summary: 'Confirm it with the code, for orders in the next hour',
  })
  @ApiOkResponse({ type: MessageDto })
  @ApiBadRequestResponse({ description: 'Wrong or expired code.' })
  async confirmGuestPhone(@Body() dto: ConfirmPhoneDto) {
    await this.accounts.confirmGuestPhone(dto);
    return { message: 'Your phone number is confirmed.' };
  }

  @Post('orders')
  @IdempotentRoute()
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({ summary: 'Order without an account' })
  @ApiCreatedResponse({ type: PlacedOrderDto })
  @ApiBadRequestResponse({ description: 'Something cannot be ordered.' })
  guestOrder(@Body() dto: GuestOrderDto) {
    return this.shop.guestOrder(dto);
  }

  @Get('orders/:number')
  @ApiOperation({ summary: 'An order, with its token' })
  @ApiOkResponse({ type: CustomerOrderDto })
  @ApiNotFoundResponse()
  async order(@Param('number') number: string, @Query() query: TokenQueryDto) {
    return this.shop.toDto(await this.shop.withToken(number, query.token));
  }

  @Post('orders/:number/pay')
  @HttpCode(200)
  @Throttle(PUBLIC_THROTTLE)
  @ApiOperation({ summary: 'Pay what is due online, with the token' })
  @ApiOkResponse({ type: PaymentUrlDto })
  async pay(@Param('number') number: string, @Body() dto: GuestPayDto) {
    const row = await this.shop.withToken(number, dto.token);
    return { paymentUrl: await this.payments.start(row, dto.paymentMethod) };
  }

  @Get('orders/:number/invoice')
  @BypassTransform()
  @Throttle(PUBLIC_THROTTLE)
  @ApiOperation({ summary: 'An order as a PDF, with its token' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async invoice(
    @Param('number') number: string,
    @Query() query: TokenQueryDto,
  ) {
    const row = await this.shop.withToken(number, query.token);
    return documentFile(await this.invoices.render(row), 'pdf');
  }

  @Get('order-tracking/:number')
  @Throttle(PUBLIC_THROTTLE)
  @ApiOperation({ summary: 'The status of an order, by its number' })
  @ApiOkResponse({ type: OrderTrackingDto })
  @ApiNotFoundResponse()
  track(@Param('number') number: string) {
    return this.shop.track(number);
  }

  @Post('warranty-requests')
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({ summary: 'Ask for warranty service' })
  @ApiCreatedResponse({ type: FormReceivedDto })
  async warrantyRequest(@Body() dto: PublicWarrantyRequestDto) {
    const { number } = await this.warranty.create(null, dto);
    return { number };
  }

  @Post('product-verifications')
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({ summary: 'Ask whether a product is genuine' })
  @ApiCreatedResponse({ type: FormReceivedDto })
  async verify(@Body() dto: CreateProductVerificationDto) {
    await this.verifications.create(null, dto);
    return { number: null };
  }

  @Post('product-verifications/search')
  @HttpCode(200)
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({ summary: 'How the requests of a phone number went' })
  @ApiOkResponse({ type: VerifiedProductListDto })
  async verified(@Body() { phone }: VerificationSearchDto) {
    const rows = await this.prisma.productVerification.findMany({
      where: { phone },
      select: {
        status: true,
        createdAt: true,
        product: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return {
      items: rows.map(({ product, ...row }) => ({
        ...row,
        product: product?.name ?? null,
      })),
    };
  }
}

/**
 * Where the gateways send the customer's browser back to. What it carries
 * is not trusted: the gateway is asked, then the customer goes on to the
 * storefront.
 */
@ApiExcludeController()
@Public()
@SkipThrottle()
@Controller('storefront/payments')
export class PaymentReturnsController {
  private readonly logger = new Logger(PaymentReturnsController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: OrderPayments,
    private readonly access: OrderAccess,
  ) {}

  @Post('sslcommerz/:result')
  @Redirect()
  @BypassTransform()
  sslcommerz(@Param('result') result: string, @Body() body: unknown) {
    const tranId = text((body as Record<string, unknown> | null)?.tran_id);
    return this.back(
      { tranId: tranId ?? '', gateway: OrderPaymentMethod.SSLCOMMERZ },
      false,
      result === 'cancel',
    );
  }

  @Get('bkash/callback')
  @Redirect()
  @BypassTransform()
  bkash(
    @Query('paymentID') paymentID: unknown,
    @Query('status') status: unknown,
  ) {
    return this.back(
      { gatewayRef: text(paymentID) ?? '', gateway: OrderPaymentMethod.BKASH },
      status === 'success',
      status === 'cancel',
    );
  }

  private async back(
    where: {
      tranId?: string;
      gatewayRef?: string;
      gateway: OrderPaymentMethod;
    },
    complete: boolean,
    cancelled: boolean,
  ) {
    const payment = await this.prisma.orderPayment.findFirst({
      where,
      select: { id: true, order: { select: { id: true, number: true } } },
    });
    let state: OrderPaymentState | null = null;
    if (payment) {
      try {
        state = await this.payments.settle(payment.id, complete);
      } catch (err) {
        // The webhook, the next check or staff settle it.
        this.logger.error(
          `[STOREFRONT] Payment of ${payment.order.number} not checked: ${(err as Error).message}`,
        );
      }
    }
    const result =
      state === OrderPaymentState.SUCCESSFUL
        ? 'successful'
        : cancelled || state === OrderPaymentState.CANCELLED
          ? 'canceled'
          : 'failed';
    // 303: the gateway's POST goes on as a GET. The page gets the order's
    // token: payment ids are random, known to the customer and the gateway.
    return {
      url: await this.access.page(result, payment?.order ?? null),
      statusCode: 303,
    };
  }
}
