import {
  Equals,
  IsDateString,
  IsInt,
  IsString,
  Matches,
  Min,
} from "class-validator";
export class CreateOfferDto {
  @IsInt() @Min(1) public expectedInvoiceVersion!: number;
  @Matches(/^[1-9][0-9]*$/) public advanceAmount!: string;
  @Matches(/^[1-9][0-9]*$/) public funderRepaymentAmount!: string;
  @Matches(/^[0-9]+$/) public platformFeeAmount!: string;
  @IsDateString() public expiresAt!: string;
  @Equals(true) public disclosureAccepted!: true;
  @IsString()
  @Matches(/^sandbox-financing-disclosure-v[0-9]+$/)
  public disclosureVersion!: string;
}
export class AcceptOfferDto {
  @IsInt() @Min(1) public expectedInvoiceVersion!: number;
  @IsInt() @Min(1) public expectedOfferVersion!: number;
  @Matches(/^[a-f0-9]{64}$/) public termsCommitment!: string;
  @Equals(true) public disclosureAccepted!: true;
  @IsString()
  @Matches(/^sandbox-financing-disclosure-v[0-9]+$/)
  public disclosureVersion!: string;
}
export class WithdrawOfferDto {
  @IsInt()
  @Min(1)
  public expectedOfferVersion!: number;
}
