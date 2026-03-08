import { Type } from "class-transformer";
import { IsDateString, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateNested } from "class-validator";

export class CreateInvoiceDataDto {
  @IsUUID() public buyerId!: string;
  @IsString() @MinLength(1) @MaxLength(80) public invoiceReference!: string;
  @IsDateString({ strict: true }) public issueDate!: string;
  @IsDateString({ strict: true }) public dueDate!: string;
  @Matches(/^C[A-Z2-7]{55}$/) public assetContract!: string;
  @Matches(/^[1-9][0-9]*$/) public amountBaseUnits!: string;
  @IsOptional() @IsString() @MaxLength(80) public purchaseOrderReference?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) public description?: string | null;
}

export class CreateInvoiceDto {
  @ValidateNested() @Type(() => CreateInvoiceDataDto) public data!: CreateInvoiceDataDto;
}
