import { Equals, IsInt, Min } from "class-validator";

export class PrepareFundingDto {
  @IsInt() @Min(1) public expectedInvoiceVersion!: number;
  @IsInt() @Min(1) public expectedOfferVersion!: number;
  @Equals(true) public disclosureAccepted!: true;
  @Equals("sandbox-funding-disclosure-v1")
  public disclosureVersion!: "sandbox-funding-disclosure-v1";
}

export class AuthorizeFundingDto {
  @IsInt() @Min(1) public expectedVersion!: number;
  @Equals(true) public walletAuthorizationConfirmed!: true;
}
