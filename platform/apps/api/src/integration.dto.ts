import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsISO8601, IsString, Matches, MaxLength, Min, MinLength } from "class-validator";

export class CreateAnchorTransactionDto {
  @IsIn(["deposit","withdrawal"]) public direction!:"deposit"|"withdrawal";
  @IsString() @Matches(/^[1-9][0-9]{0,37}$/) public amount!:string;
  @IsIn(["complete","refund","fail"]) public scenario!:"complete"|"refund"|"fail";
}
export class CreateWebhookEndpointDto {
  @IsString() @MinLength(1) @MaxLength(80) public displayName!:string;
  @IsString() @MaxLength(500) public targetUrl!:string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsString({each:true}) public eventTypes!:string[];
}
export class DisableWebhookEndpointDto { @IsInt() @Min(1) public expectedVersion!:number; }
export class RequestFinancialExportDto {
  @IsIn(["journal","portfolio","audit_evidence"]) public kind!:"journal"|"portfolio"|"audit_evidence";
  @IsIn(["jsonl","csv"]) public format!:"jsonl"|"csv";
  @IsISO8601({strict:true}) public asOf!:string;
}
