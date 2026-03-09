import { render } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import type { ComplianceDetail } from "@/lib/types";
import { ComplianceActions } from "./compliance-actions";
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:vi.fn()})}));
const context:ComplianceDetail={profile:"sandbox_testnet",counterparty:{organizationId:"subject",displayLabel:"Aurora Retail (Fictional)",state:"approved",riskTier:"low",jurisdiction:"PH",policyVersion:"sandbox-kyb-v1",version:1,lastReviewedAt:null,nextReviewAt:null},beneficialOwnership:{records:[],totalBasisPoints:0,identityDataStored:false},screenings:[],cases:[],qualifications:[],permittedActions:{screen:true,decide:false},disclosure:"Fictional only."};
describe("compliance actions",()=>{it("gates mock screening acknowledgement without accessibility violations",async()=>{const{container,getByRole}=render(<ComplianceActions organizationId="operator" context={context}/>);expect(getByRole("button",{name:"Run mock screening"})).toBeDisabled();expect((await axe.run(container)).violations).toEqual([])})});
