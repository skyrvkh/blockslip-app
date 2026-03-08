import { render } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it } from "vitest";
import type { EvidenceContext } from "@/lib/types";
import { EvidenceUploader } from "./evidence-uploader";

const context: EvidenceContext = {
  invoice: { id: "50000000-0000-4000-8000-000000000001", reference: "INV-1000-DEMO", state: "draft", version: 1 },
  evidence: { id: null, version: 1, status: "draft", files: [] },
  policy: { allowedCategories: ["invoice_pdf"], allowedMimeTypes: ["application/pdf"], maxSizeBytes: 20 * 1024 * 1024, requiredCategory: "invoice_pdf", fictionalDocumentsOnly: true },
  permittedActions: { upload: { enabled: true, disabledReason: null } },
};

describe("evidence uploader", () => {
  it("renders a clear empty state without automated accessibility violations", async () => {
    const { container, getByText, getByLabelText } = render(<EvidenceUploader organizationId="10000000-0000-4000-8000-000000000001" context={context} />);
    expect(getByText("No evidence added")).toBeInTheDocument();
    expect(getByLabelText("Choose simulated invoice PDF")).toHaveAttribute("accept", "application/pdf,.pdf");
    expect((await axe.run(container)).violations).toEqual([]);
  });

  it("explains a permission-redacted state", () => {
    const blocked = { ...context, permittedActions: { upload: { enabled: false, disabledReason: "Invoice is no longer editable" } } };
    const { getByText, getByLabelText } = render(<EvidenceUploader organizationId="10000000-0000-4000-8000-000000000001" context={blocked} />);
    expect(getByLabelText("Choose simulated invoice PDF")).toBeDisabled();
    expect(getByText("Invoice is no longer editable")).toBeInTheDocument();
  });
});
