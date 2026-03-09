import type { Pool } from "pg";

export type SellerInvoiceRow = Readonly<{
  id: string; reference: string; buyerLabel: string; amountBaseUnits: string; assetCode: string; decimals: number;
  state: string; dueDate: string; updatedAt: string;
}>;

export type SellerInvoiceQuery = Readonly<{
  search?: string; states?: string[]; dueFrom?: string; dueTo?: string; needsAction?: boolean;
  pageSize: number; cursor?: { updatedAt: string; id: string };
}>;

export class SellerInvoiceRepository {
  public constructor(private readonly pool: Pool) {}

  public async list(organizationId: string, query: SellerInvoiceQuery): Promise<{ rows: SellerInvoiceRow[]; hasNextPage: boolean; summary: { total: number; drafts: number; needsAction: number; underReview: number; activeFinancing: number } }> {
    const values: unknown[] = [organizationId];
    const where = ["invoices.organization_id = $1"];
    const add = (clause: (index: number) => string, value: unknown): void => { values.push(value); where.push(clause(values.length)); };
    if (query.search) add((i) => `(invoices.normalized_reference LIKE $${i} OR upper(buyers.display_label) LIKE $${i})`, `%${query.search.trim().toUpperCase()}%`);
    if (query.states?.length) add((i) => `invoices.state = ANY($${i}::text[])`, query.states);
    if (query.dueFrom) add((i) => `invoices.due_at >= $${i}::date`, query.dueFrom);
    if (query.dueTo) add((i) => `invoices.due_at < ($${i}::date + interval '1 day')`, query.dueTo);
    if (query.needsAction) where.push("invoices.state IN ('draft','ready_to_submit','rejected','past_due','defaulted')");
    if (query.cursor) {
      values.push(query.cursor.updatedAt, query.cursor.id);
      where.push(`(invoices.updated_at, invoices.id) < ($${values.length - 1}::timestamptz, $${values.length}::uuid)`);
    }
    values.push(query.pageSize + 1);
    const result = await this.pool.query<{ id:string;invoice_number:string;display_label:string;invoice_amount:string;asset_code:string;asset_decimals:number;state:string;due_date:string;updated_at:Date }>(`SELECT invoices.id,invoices.invoice_number,buyers.display_label,invoices.invoice_amount,invoices.asset_code,invoices.asset_decimals,invoices.state,invoices.due_at::date::text AS due_date,invoices.updated_at
      FROM invoice.invoices JOIN platform.buyers ON buyers.id=invoices.buyer_id AND buyers.organization_id=invoices.organization_id
      WHERE ${where.join(" AND ")} ORDER BY invoices.updated_at DESC,invoices.id DESC LIMIT $${values.length}`, values);
    const summary = await this.pool.query<{total:number;drafts:number;needs_action:number;under_review:number;active_financing:number}>(`SELECT count(*)::int total,count(*) FILTER(WHERE state='draft')::int drafts,count(*) FILTER(WHERE state IN('draft','ready_to_submit','rejected','past_due','defaulted'))::int needs_action,count(*) FILTER(WHERE state IN('submitted','duplicate_review_required'))::int under_review,count(*) FILTER(WHERE state IN('offer_made','offer_accepted','funded','advanced','partially_repaid','past_due'))::int active_financing FROM invoice.invoices WHERE organization_id=$1`,[organizationId]);
    return { rows: result.rows.slice(0,query.pageSize).map((row)=>({id:row.id,reference:row.invoice_number,buyerLabel:row.display_label,amountBaseUnits:row.invoice_amount,assetCode:row.asset_code,decimals:row.asset_decimals,state:row.state,dueDate:row.due_date,updatedAt:row.updated_at.toISOString()})), hasNextPage:result.rows.length>query.pageSize, summary:{total:summary.rows[0]!.total,drafts:summary.rows[0]!.drafts,needsAction:summary.rows[0]!.needs_action,underReview:summary.rows[0]!.under_review,activeFinancing:summary.rows[0]!.active_financing} };
  }
}
