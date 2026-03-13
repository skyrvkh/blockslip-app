import { Type } from "class-transformer";
import { IsIn, IsInt, IsMimeType, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";

export class CreateEvidenceUploadDataDto {
  @IsInt() @Min(1) public evidenceVersion!: number;
  @IsIn(["invoice_pdf", "purchase_order", "delivery_evidence", "contract", "other"])
  public category!: string;
  @IsString() @MinLength(1) @MaxLength(180) public displayName!: string;
  @IsMimeType() public declaredMimeType!: string;
  @IsInt() @Min(1) @Max(20 * 1024 * 1024) public declaredSizeBytes!: number;
  @Matches(/^[a-fA-F0-9]{64}$/) public sha256Hex!: string;
}

export class CreateEvidenceUploadDto {
  @IsInt() @Min(1) public expectedInvoiceVersion!: number;
  @ValidateNested() @Type(() => CreateEvidenceUploadDataDto) public data!: CreateEvidenceUploadDataDto;
}
