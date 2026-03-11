import { IsIn, IsInt, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from "class-validator";

const units = /^[1-9][0-9]{0,37}$/;

export class PoolAmountDto { @IsString() @Matches(units) public amount!: string; }
export class PoolWithdrawalDto { @IsString() @Matches(units) public shares!: string; }
export class PoolTransferDto {
  @IsUUID() public toOrganizationId!: string;
  @IsString() @Matches(units) public shares!: string;
}
export class PoolAllocationDto {
  @IsUUID() public invoiceId!: string;
  @IsString() @Matches(units) public advanceAmount!: string;
  @IsString() @Matches(units) public expectedRepayment!: string;
}
export class PoolRepaymentDto {
  @IsString() @Matches(units) public amount!: string;
  @IsString() @MinLength(1) @MaxLength(200) public sourceReference!: string;
}
export class PoolLossDto {
  @IsString() @Matches(units) public amount!: string;
  @IsString() @MinLength(3) @MaxLength(500) public rationale!: string;
}
export class PoolStateDto {
  @IsInt() @Min(1) @Max(2_147_483_647) public expectedVersion!: number;
  @IsIn(["active", "suspended", "wind_down"]) public state!: "active" | "suspended" | "wind_down";
}
