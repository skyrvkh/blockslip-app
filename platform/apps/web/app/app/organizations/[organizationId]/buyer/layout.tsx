import Link from "next/link";
import { apiGet } from "@/lib/api";
import type { SessionContext } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function BuyerLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ organizationId: string }>;
}) {
  const { organizationId } = await params;
  const session = await apiGet<SessionContext>(
    "/v1/session/context",
    organizationId,
  );
  return (
    <div className="app-frame">
      <header className="topbar">
        <Link className="brand" href="/">
          <span className="brand-mark">B</span>Blockslips
        </Link>
        <div className="context">
          <span className="network">Testnet buyer</span>
          <span>{session.selectedOrganization.displayName}</span>
          <strong>{session.user.displayName}</strong>
        </div>
      </header>
      <aside className="sidebar">
        <nav aria-label="Buyer workspace">
          <span className="sidebar-label">Invoice payment instructions</span>
          <a aria-disabled="true">Payment history</a>
          <a aria-disabled="true">Confirmations</a>
        </nav>
      </aside>
      <main className="app-main" id="main">
        {children}
      </main>
    </div>
  );
}
