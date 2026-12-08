import { applyDecorators } from '@nestjs/common';
import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import {
  DocPaymentStatus,
  Gender,
  OrderPaymentMethod,
  OrderStatus,
  ReviewStatus,
  ShipmentState,
  SocialProvider,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { PaginatedResult } from '../../common/pagination/paginated-result.interface.js';
import { PaginationMetaDto } from '../../common/pagination/pagination-meta.dto.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../common/validation/optional-not-null.js';
import { IsPhone } from '../../common/validation/phone.js';
import { IsDay } from '../accounting/dto/common.dto.js';
import { CreateWarrantyRequestDto } from '../after-sales/dto/after-sales.dto.js';
import { ContactAddressDto } from '../contacts/dto/contact-details.dto.js';
import { toNote } from '../finance/dto/money-entry.dto.js';
import {
  DeliveryDto,
  OrderItemDto,
  OrderItemInputDto,
} from '../orders/dto/order.dto.js';
import { toCouponCode } from '../promotions/dto/coupon.dto.js';
import { ONLINE_MAX_QUANTITY } from '../orders/services/order-catalog.service.js';

const toEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() || null : value;

// ------------------------------------------------------------------- sign-in

class NewPasswordDto {
  // bcrypt only uses the first 72 bytes.
  @ApiProperty({ minLength: 8, maxLength: 72 })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password!: string;
}

class EmailDto {
  @ApiProperty({ example: 'farhana@example.com' })
  @Transform(toEmail)
  @IsEmail()
  @MaxLength(100)
  email!: string;
}

export class RegisterDto extends NewPasswordDto {
  @ApiProperty({ example: 'Farhana Akter' })
  @Transform(toNote)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name!: string;

  @ApiProperty({ example: 'farhana@example.com' })
  @Transform(toEmail)
  @IsEmail()
  @MaxLength(100)
  email!: string;

  @ApiProperty({ example: '01712345678' })
  @IsPhone()
  phone!: string;
}

export class CustomerLoginDto {
  @ApiProperty({ description: 'Email address or phone number' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  login!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password!: string;
}

export class SocialTokenDto {
  @ApiProperty({
    description: 'Google and Facebook: the access token; Apple: the ID token',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  token!: string;
}

export class SocialLoginDto extends SocialTokenDto {
  @ApiPropertyOptional({
    description: 'Apple sends the name to the app only, and only once',
  })
  @IsOptionalNotNull()
  @Transform(toNote)
  @IsString()
  @MaxLength(150)
  name?: string;
}

export class ForgotDto extends EmailDto {}

export class ConfirmEmailDto extends EmailDto {
  @ApiProperty({ example: '482913' })
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code!: string;
}

export class PhoneCodeDto {
  @ApiProperty({ example: '01712345678' })
  @IsPhone()
  phone!: string;
}

export class ConfirmPhoneDto extends PhoneCodeDto {
  @ApiProperty({ example: '482913' })
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code!: string;
}

export class ResetDto extends ConfirmEmailDto {
  @ApiProperty({ minLength: 8, maxLength: 72 })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password!: string;
}

export class ChangeCustomerPasswordDto extends NewPasswordDto {
  @ApiPropertyOptional({ description: 'Needed when you have one' })
  @IsOptionalNotNull()
  @IsString()
  @MaxLength(128)
  currentPassword?: string;
}

export class SignedInDto {
  @ApiProperty({ description: 'Send as a Bearer token' }) token!: string;
  @ApiProperty() expiresAt!: Date;
}

export class MessageDto {
  @ApiProperty() message!: string;
}

// ------------------------------------------------------------------- profile

export class UpdateProfileDto {
  @ApiPropertyOptional()
  @IsOptionalNotNull()
  @Transform(toNote)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;

  @ApiPropertyOptional({ example: '01712345678' })
  @IsOptionalNotNull()
  @IsPhone()
  phone?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsPhone()
  secondaryPhone?: string | null;

  @ApiPropertyOptional({ enum: Gender, enumName: 'Gender', nullable: true })
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '1996-03-21' })
  @IsOptional()
  @IsDay('dateOfBirth')
  dateOfBirth?: string | null;
}

export class CustomerProfileDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty() emailVerified!: boolean;
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
  @ApiProperty() phoneVerified!: boolean;
  @ApiProperty({ type: String, nullable: true })
  secondaryPhone!: string | null;
  @ApiProperty({ enum: Gender, enumName: 'Gender', nullable: true })
  gender!: Gender | null;
  @ApiProperty({ type: String, nullable: true }) dateOfBirth!: string | null;
  @ApiProperty() hasPassword!: boolean;
  @ApiProperty({ type: String, nullable: true }) photoUrl!: string | null;
}

export class SocialAccountDto {
  @ApiProperty({ enum: SocialProvider, enumName: 'SocialProvider' })
  provider!: SocialProvider;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty() connectedAt!: Date;
}

export class SocialAccountListDto {
  @ApiProperty({ type: [SocialAccountDto] }) items!: SocialAccountDto[];
}

export class AddressListDto {
  @ApiProperty({ type: [ContactAddressDto] }) items!: ContactAddressDto[];
}

// ------------------------------------------------------------ cart, wishlist

export class CartItemInputDto extends OmitType(OrderItemInputDto, [
  'quantity',
] as const) {
  @ApiProperty({ minimum: 1, maximum: ONLINE_MAX_QUANTITY })
  @IsInt()
  @Min(1)
  @Max(ONLINE_MAX_QUANTITY)
  quantity!: number;
}

export class UpdateCartItemDto extends PartialType(
  OmitType(CartItemInputDto, ['variantId', 'preOwnedId'] as const),
  UPDATE_DTO_OPTIONS,
) {
  @ApiPropertyOptional({ description: 'Part of the next checkout' })
  @IsOptionalNotNull()
  @IsBoolean()
  isSelected?: boolean;
}

export class SelectCartDto {
  @ApiProperty({ description: 'Tick or untick every item' })
  @IsBoolean()
  isSelected!: boolean;
}

// -------------------------------------------------------------------- orders

const CouponField = () =>
  applyDecorators(
    ApiPropertyOptional({ type: String, nullable: true, example: 'EID10' }),
    IsOptional(),
    Transform(toCouponCode),
    IsString(),
    MaxLength(50),
  );

class PayingDto extends DeliveryDto {
  @ApiProperty({ enum: OrderPaymentMethod, enumName: 'OrderPaymentMethod' })
  @IsEnum(OrderPaymentMethod)
  paymentMethod!: OrderPaymentMethod;

  @ApiPropertyOptional({
    default: false,
    description: 'Pay only the booking amount online now',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  bookingOnly?: boolean;

  @CouponField()
  couponCode?: string | null;
}

/** The ticked items of the cart. */
export class CheckoutDto extends PayingDto {}

export class GuestOrderDto extends PayingDto {
  @ApiProperty({ type: [CartItemInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CartItemInputDto)
  items!: CartItemInputDto[];

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(toEmail)
  @IsEmail()
  @MaxLength(100)
  email?: string | null;
}

/** The ticked items of the cart. */
export class CartQuoteDto {
  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  districtId?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  areaId?: number | null;

  @CouponField()
  couponCode?: string | null;
}

export class QuoteDto extends CartQuoteDto {
  @ApiProperty({ type: [CartItemInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CartItemInputDto)
  items!: CartItemInputDto[];
}

class QuoteLineDto extends OmitType(OrderItemDto, [
  'id',
  'purchasePoint',
] as const) {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Why it cannot be ordered now',
  })
  problem!: string | null;
}

export class QuoteResultDto {
  @ApiProperty({ type: [QuoteLineDto] }) items!: QuoteLineDto[];
  @ApiProperty() goodsTotal!: string;
  @ApiProperty() careTotal!: string;
  @ApiProperty() couponDiscount!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Why the coupon does not work; the totals are without it',
  })
  couponProblem!: string | null;
  @ApiProperty() shippingCharge!: string;
  @ApiProperty() grandTotal!: string;
  @ApiProperty({ description: 'To pay when booking only; 0: not offered' })
  bookingTotal!: string;
}

export class PayOrderDto {
  @ApiProperty({
    enum: [OrderPaymentMethod.SSLCOMMERZ, OrderPaymentMethod.BKASH],
  })
  @IsEnum(OrderPaymentMethod)
  paymentMethod!: OrderPaymentMethod;
}

export class GuestPayDto extends PayOrderDto {
  @ApiProperty()
  @IsString()
  @MaxLength(100)
  token!: string;
}

export class TokenQueryDto {
  @ApiProperty({ description: 'From the order response or the email link' })
  @IsString()
  @MaxLength(100)
  token!: string;
}

export class PaymentUrlDto {
  @ApiProperty({ description: 'Send the customer there' }) paymentUrl!: string;
}

class CustomerPaymentDto {
  @ApiProperty({ enum: OrderPaymentMethod, enumName: 'OrderPaymentMethod' })
  gateway!: OrderPaymentMethod;
  @ApiProperty() amount!: string;
  @ApiProperty({ type: String, nullable: true })
  transactionId!: string | null;
  @ApiProperty() at!: Date;
}

class CustomerHistoryDto {
  @ApiProperty({ enum: OrderStatus, enumName: 'OrderStatus' })
  status!: OrderStatus;
  @ApiProperty() label!: string;
  @ApiProperty() at!: Date;
}

class ParcelNewsDto {
  @ApiProperty({ example: 'In transit' }) status!: string;
  @ApiProperty({ type: String, nullable: true }) message!: string | null;
  @ApiProperty() at!: Date;
}

class CustomerParcelDto {
  @ApiProperty({ example: 'Pathao' }) courier!: string;
  @ApiProperty() trackingCode!: string;
  @ApiProperty({ type: String, nullable: true }) trackingUrl!: string | null;
  @ApiProperty({ enum: ShipmentState, enumName: 'ShipmentState' })
  state!: ShipmentState;
  @ApiProperty({ type: [ParcelNewsDto], description: 'Newest first' })
  history!: ParcelNewsDto[];
}

export class CustomerOrderDto {
  @ApiProperty() id!: string;
  @ApiProperty() number!: string;
  @ApiProperty({ enum: OrderStatus, enumName: 'OrderStatus' })
  status!: OrderStatus;
  @ApiProperty({ example: 'On the way' }) statusLabel!: string;
  @ApiProperty({ enum: OrderPaymentMethod, enumName: 'OrderPaymentMethod' })
  paymentMethod!: OrderPaymentMethod;
  @ApiProperty({ enum: DocPaymentStatus, enumName: 'DocPaymentStatus' })
  paymentStatus!: DocPaymentStatus;
  @ApiProperty({ type: [OrderItemDto] }) items!: OrderItemDto[];
  @ApiProperty() goodsTotal!: string;
  @ApiProperty() careTotal!: string;
  @ApiProperty({ type: String, nullable: true }) couponCode!: string | null;
  @ApiProperty() couponDiscount!: string;
  @ApiProperty() shippingCharge!: string;
  @ApiProperty() grandTotal!: string;
  @ApiProperty() bookingTotal!: string;
  @ApiProperty() paidAmount!: string;
  @ApiProperty() dueAmount!: string;
  @ApiProperty() recipientName!: string;
  @ApiProperty() recipientPhone!: string;
  @ApiProperty() address!: string;
  @ApiProperty({ type: String, nullable: true }) customerNote!: string | null;
  @ApiProperty({ type: String, nullable: true, description: "The courier's" })
  trackUrl!: string | null;
  @ApiProperty({ type: [CustomerPaymentDto] }) payments!: CustomerPaymentDto[];
  @ApiProperty({ type: [CustomerHistoryDto] }) history!: CustomerHistoryDto[];
  @ApiProperty({ type: [CustomerParcelDto] }) parcels!: CustomerParcelDto[];
  @ApiProperty() placedAt!: Date;
}

export class CustomerOrderListDto implements PaginatedResult<CustomerOrderDto> {
  @ApiProperty({ type: [CustomerOrderDto] }) items!: CustomerOrderDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class PlacedOrderDto {
  @ApiProperty({ type: CustomerOrderDto }) order!: CustomerOrderDto;
  @ApiProperty({ description: 'Opens the order without signing in' })
  token!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Online payment: send the customer there',
  })
  paymentUrl!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The order is placed but its payment did not open; pay again',
  })
  paymentError!: string | null;
}

export class OrderTrackingDto {
  @ApiProperty() number!: string;
  @ApiProperty({ enum: OrderStatus, enumName: 'OrderStatus' })
  status!: OrderStatus;
  @ApiProperty() statusLabel!: string;
  @ApiProperty() updatedAt!: Date;
}

class StatusDto {
  @ApiProperty({ enum: OrderStatus, enumName: 'OrderStatus' })
  status!: OrderStatus;
  @ApiProperty() label!: string;
}

export class OrderOptionsDto {
  @ApiProperty({
    description:
      'Guests confirm their phone number with an SMS code before ordering',
  })
  guestPhoneCodeRequired!: boolean;

  @ApiProperty({
    enum: OrderPaymentMethod,
    enumName: 'OrderPaymentMethod',
    isArray: true,
  })
  paymentMethods!: OrderPaymentMethod[];
  @ApiProperty({ type: [StatusDto] }) statuses!: StatusDto[];
}

class MonthDto {
  @ApiProperty({ example: '2026-12' }) month!: string;
  @ApiProperty() total!: string;
}

/** A unit with a serial, bought with an order of this account. */
export class CustomerDeviceDto {
  @ApiProperty() serial!: string;
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ type: String, nullable: true }) imageUrl!: string | null;
  @ApiProperty({ example: '2026-12-08' }) boughtOn!: string;
  @ApiProperty({ type: String, nullable: true }) warrantyUntil!: string | null;
}

export class CustomerDashboardDto {
  @ApiProperty({ type: CustomerProfileDto }) profile!: CustomerProfileDto;
  @ApiProperty() orders!: number;
  @ApiProperty() activeOrders!: number;
  @ApiProperty() cartItems!: number;
  @ApiProperty() wishlistItems!: number;
  @ApiProperty({ description: 'Delivered orders' }) spent!: string;
  @ApiProperty({ type: [MonthDto], description: 'The last 6 months' })
  monthlySpending!: MonthDto[];
  @ApiProperty({ type: ContactAddressDto, nullable: true })
  defaultAddress!: ContactAddressDto | null;
  @ApiProperty({ type: [CustomerOrderDto] }) recentOrders!: CustomerOrderDto[];
  @ApiProperty({ type: [CustomerDeviceDto], description: 'The newest 20' })
  devices!: CustomerDeviceDto[];
}

// --------------------------------------------------------------------- forms

export class PublicWarrantyRequestDto extends OmitType(
  CreateWarrantyRequestDto,
  ['adminNote'] as const,
) {}

export class FormReceivedDto {
  @ApiProperty({ type: String, nullable: true, example: 'WR-000012' })
  number!: string | null;
}

export class VerificationSearchDto {
  @ApiProperty({ example: '01712345678' })
  @IsPhone()
  phone!: string;
}

class VerifiedProductDto {
  @ApiProperty({ type: String, nullable: true }) product!: string | null;
  @ApiProperty({ enum: ReviewStatus, enumName: 'ReviewStatus' })
  status!: ReviewStatus;
  @ApiProperty() createdAt!: Date;
}

export class VerifiedProductListDto {
  @ApiProperty({ type: [VerifiedProductDto] }) items!: VerifiedProductDto[];
}

class PlaceDto {
  @ApiProperty() id!: number;
  @ApiProperty() name!: string;
}

export class DistrictListDto {
  @ApiProperty({ type: [PlaceDto] }) items!: PlaceDto[];
}

class AreaDto extends PlaceDto {
  @ApiProperty({ type: String, nullable: true }) thana!: string | null;
  @ApiProperty({ type: String, nullable: true }) postcode!: string | null;
}

export class AreaListDto {
  @ApiProperty({ type: [AreaDto] }) items!: AreaDto[];
}
