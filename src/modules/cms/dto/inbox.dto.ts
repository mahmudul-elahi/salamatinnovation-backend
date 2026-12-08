import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { ApplicantStatus, Gender } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { FormNullable } from '../../../common/validation/form-data.js';
import { IsPhone } from '../../../common/validation/phone.js';
import { trim } from '../../catalog/dto/catalog-fields.js';
import { BooleanQuery, OptionalText, RequiredText } from './fields.js';

const Email = (max: number) => (target: object, key: string) => {
  ApiProperty()(target, key);
  Transform(trim)(target, key);
  IsEmail()(target, key);
  MaxLength(max)(target, key);
};

// ---------------------------------------------------------------- applicants

/** A form of the website (multipart, with the CV). */
export class ApplyForJobDto {
  @RequiredText(150) name!: string;
  @Email(255) email!: string;
  @ApiProperty() @IsPhone() phone!: string;
  @ApiPropertyOptional({ enum: Gender, enumName: 'Gender', nullable: true })
  @FormNullable()
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender | null;
  @ApiPropertyOptional({ type: Number, nullable: true })
  // Not @Type: it would read an empty field as 0.
  @Transform(({ obj }: { obj: { age?: unknown } }) =>
    obj.age === '' || obj.age == null ? null : Number(obj.age),
  )
  @IsOptional()
  @IsInt()
  @Min(14)
  @Max(100)
  age?: number | null;
  @OptionalText(100) department?: string | null;
  @OptionalText(500) skills?: string | null;
  @OptionalText(500) reasonToJoin?: string | null;
  @OptionalText(500) whyChooseYou?: string | null;
}

export class ApplicantCareerDto {
  @ApiProperty() id!: string;
  @ApiProperty() heading!: string;
}

export class ApplicantDto extends ApplyForJobDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: ApplicantCareerDto }) career!: ApplicantCareerDto;
  @ApiProperty({ enum: ApplicantStatus, enumName: 'ApplicantStatus' })
  status!: ApplicantStatus;
  @ApiProperty() createdAt!: Date;
}

export class ApplicantDetailDto extends ApplicantDto {
  @ApiProperty({ type: String, nullable: true, description: 'Works an hour' })
  cvUrl!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Works an hour' })
  photoUrl!: string | null;
}

export class ApplicantListDto {
  @ApiProperty({ type: [ApplicantDto] }) items!: ApplicantDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class ApplicantQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() careerId?: string;
  @ApiPropertyOptional({ enum: ApplicantStatus, enumName: 'ApplicantStatus' })
  @IsOptional()
  @IsEnum(ApplicantStatus)
  status?: ApplicantStatus;
}

export class UpdateApplicantDto {
  @ApiProperty({ enum: ApplicantStatus, enumName: 'ApplicantStatus' })
  @IsEnum(ApplicantStatus)
  status!: ApplicantStatus;
}

// ------------------------------------------------------------------ messages

export class ContactMessageDto {
  @ApiProperty() id!: string;
  @RequiredText(100) name!: string;
  @Email(100) email!: string;
  @RequiredText(190) subject!: string;
  @RequiredText(5000) message!: string;
  @ApiProperty({ type: Date, nullable: true }) readAt!: Date | null;
  @ApiProperty() createdAt!: Date;
}

export class SendMessageDto extends OmitType(ContactMessageDto, [
  'id',
  'readAt',
  'createdAt',
] as const) {}

export class ContactMessageListDto {
  @ApiProperty({ type: [ContactMessageDto] }) items!: ContactMessageDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class MessageQueryDto extends PaginationDto {
  @BooleanQuery() isRead?: boolean;
}
