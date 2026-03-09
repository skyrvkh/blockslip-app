import { Equals, IsInt, Matches, Min } from "class-validator";

export class PrepareRepaymentDto {
  @IsInt() @Min(1) public expectedInvoiceVersion!: number;
  @Matches(/^[1-9][0-9]*$/) public requestedAmount!: string;
  @Equals(true) public disclosureAccepted!: true;
  @Equals("sandbox-repayment-disclosure-v1")
  public disclosureVersion!: "sandbox-repayment-disclosure-v1";
}

export class AuthorizeRepaymentDto {
  @IsInt() @Min(1) public expectedVersion!: number;
  @Equals(true) public walletAuthorizationConfirmed!: true;
}
