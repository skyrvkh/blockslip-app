import { Equals, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, MaxLength, Min, MinLength } from "class-validator";

export class RunReconciliationDto {
  @IsOptional() @IsISO8601({ strict: true }) public windowStart?: string;
  @Equals(true) public sandboxAcknowledged!: true;
}
export class ProposeRepairDto {
  @IsIn(["mark_expected_exception"]) public action!: "mark_expected_exception";
  @IsString() @MinLength(12) @MaxLength(500) public rationale!: string;
  @Equals(true) public sandboxAcknowledged!: true;
}
export class DecideRepairDto {
  @IsInt() @Min(1) public expectedVersion!: number;
  @IsBoolean() public approve!: boolean;
  @Equals(true) public sandboxAcknowledged!: true;
}
