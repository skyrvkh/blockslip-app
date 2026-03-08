import { IsIn, IsInt, IsString, MaxLength, Min } from "class-validator";
export class ClaimReviewDto {
  @IsInt() @Min(1) public expectedVersion!: number;
}
export class DecideReviewDto {
  @IsInt() @Min(1) public expectedVersion!: number;
  @IsIn(["approve", "reject"]) public decision!: "approve" | "reject";
  @IsString()
  @IsIn([
    "evidence_verified",
    "evidence_mismatch",
    "invoice_invalid",
    "buyer_unconfirmed",
    "other",
  ])
  @MaxLength(64)
  public reasonCode!: string;
}
