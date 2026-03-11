import Link from "next/link";
import { apiGet } from "@/lib/api";
import type { SessionContext } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function FunderLayout({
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
          <span className="network">Testnet funder</span>
          <span>{session.selectedOrganization.displayName}</span>
          <strong>{session.user.displayName}</strong>
        </div>
      </header>
      <aside className="sidebar">
        <nav aria-label="Funder workspace">
          <Link
            href={`/app/organizations/${organizationId}/funder/opportunities`}
          >
            Opportunities
          </Link>
          <span className="sidebar-label">Active financing appears after offer acceptance</span>
          <Link href={`/app/organizations/${organizationId}/funder/portfolio`}>Portfolio reporting</Link>
          <Link href={`/app/organizations/${organizationId}/funder/pools`}>Liquidity pools</Link>
          <a aria-disabled="true">Mandates</a>
        </nav>
      </aside>
      <main className="app-main" id="main">
        {children}
      </main>
    </div>
  );
}
