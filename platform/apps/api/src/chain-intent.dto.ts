import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Min } from "class-validator";

export class PrepareChainIntentDto {
  @IsIn(["create_and_submit","verify","reject","make_offer","accept_offer","fund_and_advance","repay"])
  public action!: "create_and_submit" | "verify" | "reject" | "make_offer" | "accept_offer" | "fund_and_advance" | "repay";
  @IsUUID() public invoiceId!: string;
  @IsInt() @Min(1) public expectedInvoiceVersion!: number;
  @IsOptional() @IsUUID() public offerId?: string;
  @IsOptional() @Matches(/^[a-fA-F0-9]{64}$/) public commitment?: string;
  @IsOptional() @Matches(/^[1-9][0-9]*$/) public requestedAmount?: string;
}

export class SubmitSignedChainIntentDto {
  @IsString() @Matches(/^[A-Za-z0-9+/=\r\n]+$/) public signedXdr!: string;
}
