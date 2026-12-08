import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { compare, hash } from '@node-rs/bcrypt';
import {
  AuditAction,
  type CustomerAccount,
  type Prisma,
  type SocialProvider,
} from '@prisma/client';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../common/time/calendar-date.js';
import type { Plain } from '../../common/types/plain.js';
import { normalizePhone } from '../../common/validation/phone.js';
import { PrismaService } from '../../database/prisma.service.js';
import { RedisService } from '../../infrastructure/redis/redis.service.js';
import { PublicImagesService } from '../../infrastructure/images/public-images.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import { replaceImage } from '../catalog/catalog-images.js';
import { isUniqueViolation } from '../catalog/prisma-errors.js';
import { GeoService } from '../geo/geo.service.js';
import type {
  ContactAddressDto,
  ContactAddressInputDto,
  UpdateContactAddressDto,
} from '../contacts/dto/contact-details.dto.js';
import { OrderContacts } from '../orders/services/order-contacts.service.js';
import type { Customer } from './customer.js';
import { CustomerCodes } from './customer-codes.service.js';
import { CustomerSessions } from './customer-sessions.service.js';
import {
  type SocialIdentity,
  SocialVerifier,
} from './social-verifier.service.js';
import type {
  ChangeCustomerPasswordDto,
  ConfirmEmailDto,
  ConfirmPhoneDto,
  CustomerLoginDto,
  CustomerProfileDto,
  RegisterDto,
  ResetDto,
  SignedInDto,
  SocialAccountDto,
  SocialLoginDto,
  UpdateProfileDto,
} from './storefront.dto.js';

type Tx = Prisma.TransactionClient;

const FAILED_TTL_MS = 15 * 60_000;
const FAILED_MAX = 10;
const MAX_ADDRESSES = 20;
const PHOTO = { field: 'photoFileId', label: 'Photo', maxEdge: 512 };
const SMS_SENT = 'We sent a code to this phone number.';
const GUEST_PHONE_MS = 60 * 60_000;
const guestKey = (phone: string) => `guest_phone:${phone}`;
const CODE_SENT = 'If that email can be used, a 6-digit code was sent to it.';

/**
 * Storefront customers: sign-in, profile and saved addresses. An email
 * counts as theirs only once confirmed (a code, or a provider that did):
 * only then do guest orders with that email show up in their account.
 */
@Injectable()
export class CustomerAccounts {
  /** Compared when there is no account, so the answer takes as long. */
  private readonly nobody = hash('nobody has this password');

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly images: PublicImagesService,
    private readonly sessions: CustomerSessions,
    private readonly codes: CustomerCodes,
    private readonly social: SocialVerifier,
    private readonly contacts: OrderContacts,
    private readonly geo: GeoService,
  ) {}

  // ---------------------------------------------------------------- sign-in

  async register(dto: RegisterDto): Promise<SignedInDto> {
    const passwordHash = await hash(dto.password);
    const account = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const row = await tx.customerAccount.create({
          data: {
            name: dto.name,
            email: dto.email,
            phone: dto.phone,
            passwordHash,
          },
        });
        await this.record(tx, row, AuditAction.CREATED);
        return row;
      }),
    );
    return this.sessions.open(account.id);
  }

  async login(dto: CustomerLoginDto): Promise<SignedInDto> {
    const login = dto.login.trim().toLowerCase();
    const phone = normalizePhone(login);
    const key = `customer_login_failed:${phone ?? login}`;
    // Counted before comparing, so parallel guesses can't pass the limit.
    if ((await this.redis.increment(key, FAILED_TTL_MS)) > FAILED_MAX) {
      throw new HttpException(
        'Too many wrong passwords. Try again in 15 minutes, or reset your password.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const account = await this.prisma.customerAccount.findUnique({
      where: phone ? { phone } : { email: login },
    });
    const right = await compare(
      dto.password,
      account?.passwordHash ?? (await this.nobody),
    );
    if (!account?.passwordHash || !right || !account.isActive) {
      throw new UnauthorizedException('Wrong email, phone number or password.');
    }
    await this.redis.del(key);
    return this.sessions.open(account.id);
  }

  async forgot(email: string): Promise<string> {
    const account = await this.prisma.customerAccount.findUnique({
      where: { email },
    });
    await this.codes.send(
      'reset',
      email,
      email,
      account?.isActive ? account.name : null,
    );
    return CODE_SENT;
  }

  /** Ends every session. The code also confirms the email. */
  async reset(dto: ResetDto): Promise<SignedInDto> {
    await this.codes.use('reset', dto.email, dto.email, dto.code);
    const passwordHash = await hash(dto.password);
    const account = await this.prisma.customerAccount.findUnique({
      where: { email: dto.email },
    });
    if (!account?.isActive) throw new NotFoundException('Account not found.');
    await this.prisma.$transaction(async (tx) => {
      await this.proveEmail(tx, account);
      await tx.customerSession.deleteMany({ where: { accountId: account.id } });
      await tx.customerAccount.update({
        where: { id: account.id },
        data: { passwordHash },
      });
      await this.record(tx, account, AuditAction.PASSWORD_RESET);
    });
    return this.sessions.open(account.id);
  }

  // ----------------------------------------------------------------- social

  /**
   * A connected provider account signs its customer in. Otherwise it joins
   * the account with the same email, if the provider confirmed that, or
   * makes a new one.
   */
  async socialLogin(
    provider: SocialProvider,
    dto: SocialLoginDto,
  ): Promise<SignedInDto> {
    const identity = await this.social.verify(provider, dto.token);
    const linked = await this.prisma.customerSocialAccount.findUnique({
      where: { provider_providerId: { provider, providerId: identity.id } },
      include: { account: true },
    });
    const account =
      linked?.account ??
      (await this.unique(() =>
        this.prisma.$transaction((tx) =>
          this.join(tx, provider, identity, dto),
        ),
      ));
    if (!account.isActive) {
      throw new UnauthorizedException('This account is closed.');
    }
    return this.sessions.open(account.id);
  }

  private async join(
    tx: Tx,
    provider: SocialProvider,
    identity: SocialIdentity,
    dto: SocialLoginDto,
  ): Promise<CustomerAccount> {
    let account =
      identity.email &&
      (await tx.customerAccount.findUnique({
        where: { email: identity.email },
        include: { socialAccounts: true },
      }));
    if (account) {
      if (!identity.emailVerified) {
        throw new ConflictException(
          'An account already uses this email. Sign in with your password, then connect it from your profile.',
        );
      }
      if (!account.emailVerifiedAt) {
        // Whoever made this account never showed the email is theirs.
        await tx.customerSession.deleteMany({
          where: { accountId: account.id },
        });
        await tx.customerAccount.update({
          where: { id: account.id },
          data: { passwordHash: null },
        });
        account.socialAccounts = [];
      }
      await this.proveEmail(tx, account);
      if (account.socialAccounts.some((s) => s.provider === provider)) {
        throw new ConflictException(
          'Another account of this provider is connected. Sign in with that one.',
        );
      }
    }
    const row: CustomerAccount =
      account ||
      (await tx.customerAccount.create({
        data: {
          name: identity.name ?? dto.name ?? 'Customer',
          email: identity.email,
        },
      }));
    if (!account) {
      await this.record(tx, row, AuditAction.CREATED);
      if (identity.emailVerified) await this.proveEmail(tx, row);
    }
    await tx.customerSocialAccount.create({
      data: {
        accountId: row.id,
        provider,
        providerId: identity.id,
        email: identity.email,
      },
    });
    return row;
  }

  async socialAccounts(accountId: string): Promise<SocialAccountDto[]> {
    const rows = await this.prisma.customerSocialAccount.findMany({
      where: { accountId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(({ provider, email, createdAt }) => ({
      provider,
      email,
      connectedAt: createdAt,
    }));
  }

  async connect(
    customer: Customer,
    provider: SocialProvider,
    token: string,
  ): Promise<void> {
    const identity = await this.social.verify(provider, token);
    const where = { provider, providerId: identity.id };
    const linked = await this.prisma.customerSocialAccount.findUnique({
      where: { provider_providerId: where },
    });
    if (linked?.accountId === customer.id) return;
    if (linked) {
      throw new ConflictException(
        'This account is already connected to another customer.',
      );
    }
    try {
      await this.prisma.customerSocialAccount.create({
        data: { ...where, accountId: customer.id, email: identity.email },
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      throw new ConflictException(
        'Disconnect your current account of this provider first.',
      );
    }
  }

  async disconnect(
    customer: Customer,
    provider: SocialProvider,
  ): Promise<void> {
    const others = await this.prisma.customerSocialAccount.count({
      where: { accountId: customer.id, provider: { not: provider } },
    });
    if (!customer.passwordHash && others === 0) {
      throw new ConflictException(
        'Set a password first, or you could not sign in any more.',
      );
    }
    await this.prisma.customerSocialAccount.deleteMany({
      where: { accountId: customer.id, provider },
    });
  }

  // ---------------------------------------------------------------- profile

  profile(account: CustomerAccount): CustomerProfileDto {
    return {
      id: account.id,
      name: account.name,
      email: account.email,
      emailVerified: account.emailVerifiedAt !== null,
      phone: account.phone,
      phoneVerified: account.phoneVerifiedAt !== null,
      secondaryPhone: account.secondaryPhone,
      gender: account.gender,
      dateOfBirth: account.dateOfBirth && toCalendarDate(account.dateOfBirth),
      hasPassword: account.passwordHash !== null,
      photoUrl: this.images.url(account.photoFileId),
    };
  }

  /** Null removes it. */
  async setPhoto(
    customer: Customer,
    buffer: Buffer | null,
  ): Promise<CustomerProfileDto> {
    const row = await replaceImage(
      this.images,
      PHOTO,
      buffer,
      customer.photoFileId,
      (photoFileId) =>
        this.prisma.customerAccount.update({
          where: { id: customer.id },
          data: { photoFileId },
        }),
    );
    return this.profile(row);
  }

  async update(
    customer: Customer,
    { dateOfBirth, ...dto }: UpdateProfileDto,
  ): Promise<CustomerProfileDto> {
    const row = await this.unique(() =>
      this.prisma.customerAccount.update({
        where: { id: customer.id },
        data: {
          ...dto,
          // A new number is not confirmed.
          ...(dto.phone !== undefined &&
            dto.phone !== customer.phone && { phoneVerifiedAt: null }),
          dateOfBirth: dateOfBirth && fromCalendarDate(dateOfBirth),
        },
      }),
    );
    return this.profile(row);
  }

  /** Ends the other sessions. */
  async changePassword(
    customer: Customer,
    dto: ChangeCustomerPasswordDto,
  ): Promise<void> {
    if (
      customer.passwordHash &&
      !(await compare(dto.currentPassword ?? '', customer.passwordHash))
    ) {
      throw new BadRequestException('Your current password is wrong.');
    }
    const passwordHash = await hash(dto.password);
    await this.prisma.$transaction(async (tx) => {
      await tx.customerAccount.update({
        where: { id: customer.id },
        data: { passwordHash },
      });
      await tx.customerSession.deleteMany({
        where: { accountId: customer.id, id: { not: customer.sessionId } },
      });
      await this.record(tx, customer, AuditAction.PASSWORD_CHANGED);
    });
  }

  /** Confirms the present email, or a new one before it replaces it. */
  async sendEmailCode(customer: Customer, email: string): Promise<string> {
    await this.codes.send('email', customer.id, email, customer.name);
    return CODE_SENT;
  }

  async confirmEmail(
    customer: Customer,
    dto: ConfirmEmailDto,
  ): Promise<CustomerProfileDto> {
    await this.codes.use('email', customer.id, dto.email, dto.code);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        // An account that never confirmed this email loses it.
        await tx.customerAccount.updateMany({
          where: {
            email: dto.email,
            emailVerifiedAt: null,
            id: { not: customer.id },
          },
          data: { email: null },
        });
        const account = await tx.customerAccount.update({
          where: { id: customer.id },
          data: { email: dto.email, emailVerifiedAt: new Date() },
        });
        await this.claimOrders(tx, account.id, dto.email);
        return account;
      }),
    );
    return this.profile(row);
  }

  /** Confirms the present phone number, or a new one before it replaces it. */
  async sendPhoneCode(customer: Customer, phone: string): Promise<string> {
    if (phone === customer.phone && customer.phoneVerifiedAt) {
      throw new ConflictException('This phone number is confirmed already.');
    }
    await this.codes.text('phone', customer.id, phone);
    return SMS_SENT;
  }

  async confirmPhone(
    customer: Customer,
    { phone, code }: ConfirmPhoneDto,
  ): Promise<CustomerProfileDto> {
    await this.codes.use('phone', customer.id, phone, code);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        // An account that never confirmed this number loses it.
        await tx.customerAccount.updateMany({
          where: { phone, phoneVerifiedAt: null, id: { not: customer.id } },
          data: { phone: null },
        });
        return tx.customerAccount.update({
          where: { id: customer.id },
          data: { phone, phoneVerifiedAt: new Date() },
        });
      }),
    );
    return this.profile(row);
  }

  async sendGuestCode(phone: string): Promise<string> {
    await this.codes.text('guest', phone, phone);
    return SMS_SENT;
  }

  /** Good for orders to this number in the next hour. */
  async confirmGuestPhone({ phone, code }: ConfirmPhoneDto): Promise<void> {
    await this.codes.use('guest', phone, phone, code);
    await this.redis.set(guestKey(phone), '1', GUEST_PHONE_MS);
  }

  async isGuestPhoneConfirmed(phone: string): Promise<boolean> {
    return (await this.redis.get(guestKey(phone))) !== null;
  }

  /**
   * The email is theirs. If it was not confirmed before, provider accounts
   * connected meanwhile may be someone else's.
   */
  private async proveEmail(tx: Tx, account: CustomerAccount): Promise<void> {
    if (account.emailVerifiedAt) return;
    await tx.customerSocialAccount.deleteMany({
      where: { accountId: account.id },
    });
    await tx.customerAccount.update({
      where: { id: account.id },
      data: { emailVerifiedAt: new Date() },
    });
    await this.claimOrders(tx, account.id, account.email!);
  }

  /** Guest orders placed with the email become theirs. */
  private async claimOrders(
    tx: Tx,
    accountId: string,
    email: string,
  ): Promise<void> {
    // Not through Prisma's update: staff's order screens use updatedAt.
    await tx.$executeRaw`
      UPDATE orders SET "accountId" = ${accountId}
      WHERE email = ${email} AND "accountId" IS NULL`;
  }

  // -------------------------------------------------------------- addresses

  /**
   * The contact staff see, by phone number; addresses move along when the
   * phone number changed. 400 without a phone number.
   */
  async contact(customer: CustomerAccount): Promise<string> {
    if (!customer.phone) {
      throw new BadRequestException(
        'Add your phone number to your profile first.',
      );
    }
    const contactId = await this.contacts.forPhone({
      phone: customer.phone,
      name: customer.name,
      email: customer.emailVerifiedAt && customer.email,
    });
    if (contactId !== customer.contactId) {
      await this.prisma.$transaction([
        this.prisma.customerAccount.update({
          where: { id: customer.id },
          data: { contactId },
        }),
        this.prisma.contactAddress.updateMany({
          where: { accountId: customer.id },
          data: { contactId },
        }),
      ]);
    }
    return contactId;
  }

  async addresses(accountId: string): Promise<ContactAddressDto[]> {
    const rows = await this.prisma.contactAddress.findMany({
      where: { accountId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
    return Promise.all(rows.map((row) => this.addressDto(row)));
  }

  async addAddress(
    customer: Customer,
    dto: Plain<ContactAddressInputDto>,
  ): Promise<ContactAddressDto> {
    const accountId = customer.id;
    const place = await this.geo.check(dto);
    const contactId = await this.contact(customer);
    const count = await this.prisma.contactAddress.count({
      where: { accountId },
    });
    if (count >= MAX_ADDRESSES) {
      throw new BadRequestException(
        `You can save ${MAX_ADDRESSES} addresses; delete one first.`,
      );
    }
    const isDefault = dto.isDefault || count === 0;
    const row = await this.prisma.$transaction(async (tx) => {
      if (isDefault) await clearDefault(tx, accountId);
      return tx.contactAddress.create({
        data: { ...dto, ...place, isDefault, contactId, accountId },
      });
    });
    return this.addressDto(row);
  }

  async updateAddress(
    accountId: string,
    id: string,
    dto: Plain<UpdateContactAddressDto>,
  ): Promise<ContactAddressDto> {
    const before = await this.ownAddress(accountId, id);
    const keep = <T>(value: T | undefined, old: T) =>
      value === undefined ? old : value;
    const place = await this.geo.check({
      countryId: keep(dto.countryId, before.countryId),
      districtId: keep(dto.districtId, before.districtId),
      areaId: keep(dto.areaId, before.areaId),
    });
    const row = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) await clearDefault(tx, accountId);
      return tx.contactAddress.update({
        where: { id },
        data: { ...dto, ...place },
      });
    });
    return this.addressDto(row);
  }

  async removeAddress(accountId: string, id: string): Promise<void> {
    await this.ownAddress(accountId, id);
    await this.prisma.contactAddress.delete({ where: { id } });
  }

  private async ownAddress(accountId: string, id: string) {
    const row = await this.prisma.contactAddress.findFirst({
      where: { id, accountId },
    });
    if (!row) throw new NotFoundException('Address not found.');
    return row;
  }

  private async addressDto(
    row: Awaited<ReturnType<CustomerAccounts['ownAddress']>>,
  ): Promise<ContactAddressDto> {
    return {
      id: row.id,
      label: row.label,
      recipient: row.recipient,
      phone: row.phone,
      street: row.street,
      areaId: row.areaId,
      districtId: row.districtId,
      countryId: row.countryId,
      postcode: row.postcode,
      addressLine: await this.geo.addressLine(row),
      isDefault: row.isDefault,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  // ---------------------------------------------------------------- helpers

  private record(
    tx: Tx,
    account: CustomerAccount,
    action: AuditAction,
  ): Promise<void> {
    return this.audit.record(
      {
        entityType: AuditEntity.CustomerAccount,
        entityId: account.id,
        entityLabel: `${account.name} (${account.email ?? account.phone ?? 'no email'})`,
        action,
        actorId: null,
      },
      tx,
    );
  }

  private async unique<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save();
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      throw new ConflictException(
        'Another account uses this email or phone number.',
      );
    }
  }
}

const clearDefault = (tx: Tx, accountId: string) =>
  tx.contactAddress.updateMany({
    where: { accountId },
    data: { isDefault: false },
  });
