export type SnapshotTarget={organizationId:string;perspective:"seller"|"funder"};
export interface ReportingSource{targets():Promise<SnapshotTarget[]>;snapshot(organizationId:string,perspective:"seller"|"funder"):Promise<{snapshots:number}>;}
export async function processReporting(source:ReportingSource){const targets=await source.targets();let snapshots=0;for(const target of targets){const result=await source.snapshot(target.organizationId,target.perspective);snapshots+=result.snapshots;}return{targets:targets.length,snapshots};}
