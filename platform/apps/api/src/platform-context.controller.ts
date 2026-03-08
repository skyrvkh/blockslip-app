import { Controller, Get, Inject } from "@nestjs/common";
import type { RuntimeConfig } from "./runtime-config.js";

@Controller("api/v1/platform")
export class PlatformContextController {
  public constructor(@Inject("RuntimeConfig") private readonly config: RuntimeConfig) {}

  @Get("context")
  public context(): object {
    return {
      product: {
        id: "blockslips",
        name: "Blockslips",
        descriptor: "Blockchain invoice slips for transparent receivables financing",
      },
      delivery: {
        profile: this.config.deliveryProfile,
        network: this.config.network,
        productionMainnetEnabled: false,
        disclosures: ["Fictional businesses", "Simulated invoices", "Testnet assets", "No real lending claim"],
      },
      canonicalDemo: {
        asset: "USDC",
        decimals: 7,
        invoiceAmount: "10000000000",
        advanceAmount: "8000000000",
        funderRepaymentAmount: "9000000000",
        platformFeeAmount: "200000000",
        sellerResidualAmount: "800000000",
      },
    };
  }
}
