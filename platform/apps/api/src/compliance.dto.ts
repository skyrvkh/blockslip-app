import { Equals, IsIn, IsInt, IsString, MaxLength, Min, MinLength } from "class-validator";

export class RunScreeningDto {
  @IsInt() @Min(1) public expectedProfileVersion!: number;
  @IsIn(["clear", "review", "potential_match"])
  public scenario!: "clear" | "review" | "potential_match";
  @Equals(true) public fictional!: true;
}

export class DecideComplianceCaseDto {
  @IsInt() @Min(1) public expectedVersion!: number;
  @IsIn(["approve", "needs_information", "suspend", "false_positive"])
  public outcome!: "approve" | "needs_information" | "suspend" | "false_positive";
  @IsString() @MinLength(8) @MaxLength(500) public rationale!: string;
  @Equals(true) public fictional!: true;
}
