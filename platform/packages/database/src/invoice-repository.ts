import { randomUUID } from "node:crypto";
import type { Pool } from "pg";

export type InvoiceRecord = Readonly<{
  id: string;
  organizationId: string;
  invoiceNumber: string;
  assetCode: string;
  assetContract: string;
  invoiceAmount: bigint;
  dueAt: Date;
  state: string;
  version: number;
}>;

export type CreateInvoiceRecord = Readonly<{
  organizationId: string;
  sellerUserId: string;
  buyerId: string;
  invoiceNumber: string;
  buyerHash: Buffer;
  documentHash: Buffer;
  metadataHash: Buffer;
  assetCode: string;
  assetContract: string;
  assetDecimals: number;
  invoiceAmount: bigint;
  issueDate: string;
  dueAt: Date;
}>;

type InvoiceRow = {
  id: string;
  organization_id: string;
  invoice_number: string;
  asset_code: string;
  asset_contract: string;
  invoice_amount: string;
  due_at: Date;
  state: string;
  version: number;
};

function mapInvoice(row: InvoiceRow): InvoiceRecord {
  return Object.freeze({
    id: row.id,
    organizationId: row.organization_id,
    invoiceNumber: row.invoice_number,
    assetCode: row.asset_code,
    assetContract: row.asset_contract,
    invoiceAmount: BigInt(row.invoice_amount),
    dueAt: row.due_at,
    state: row.state,
    version: row.version,
  });
}

export class InvoiceRepository {
  public constructor(private readonly pool: Pool) {}

  public async createDraft(input: CreateInvoiceRecord): Promise<InvoiceRecord> {
    const result = await this.pool.query<InvoiceRow>(`INSERT INTO invoice.invoices (
      id, organization_id, seller_user_id, buyer_id, invoice_number, normalized_reference, buyer_hash, document_hash, metadata_hash,
      asset_code, asset_contract, asset_decimals, invoice_amount, issue_date, due_at, state
    ) VALUES ($1,$2,$3,$4,$5,upper(trim($5)),$6,$7,$8,$9,$10,$11,$12,$13,$14,'draft')
    RETURNING id, organization_id, invoice_number, asset_code, asset_contract, invoice_amount, due_at, state, version`, [
      randomUUID(), input.organizationId, input.sellerUserId, input.buyerId, input.invoiceNumber, input.buyerHash, input.documentHash,
      input.metadataHash, input.assetCode, input.assetContract, input.assetDecimals, input.invoiceAmount.toString(), input.issueDate, input.dueAt,
    ]);
    return mapInvoice(result.rows[0]!);
  }

  public async getById(organizationId: string, invoiceId: string): Promise<InvoiceRecord | null> {
    const result = await this.pool.query<InvoiceRow>(`SELECT id, organization_id, invoice_number, asset_code,
      asset_contract, invoice_amount, due_at, state, version FROM invoice.invoices
      WHERE organization_id = $1 AND id = $2`, [organizationId, invoiceId]);
    return result.rows[0] ? mapInvoice(result.rows[0]) : null;
  }
}
