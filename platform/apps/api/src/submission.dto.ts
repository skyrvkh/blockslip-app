import { Type } from "class-transformer";
import { Equals, IsInt, IsString, IsUUID, Matches, Min, ValidateNested } from "class-validator";

export class SubmitInvoiceDataDto {
  @IsUUID() public evidenceVersionId!: string;
  @IsString() @Matches(/^seller-attestation-sandbox-v[0-9]+$/) public legalTextVersion!: string;
  @Matches(/^[a-f0-9]{64}$/) public legalTextCommitment!: string;
  @Equals(true) public attestationAccepted!: true;
}

export class SubmitInvoiceDto {
  @ValidateNested() @Type(() => SubmitInvoiceDataDto) public data!: SubmitInvoiceDataDto;
  @IsInt() @Min(1) public expectedVersion!: number;
}
