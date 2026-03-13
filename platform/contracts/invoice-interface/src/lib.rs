#![no_std]

use soroban_sdk::{contractclient, contracttype, Address, BytesN, Env};

/// The child constructor payload is shared by the deployer and the deployed
/// invoice contract. Keeping it in a non-deployable crate prevents the
/// factory WASM from linking the invoice contract entrypoints.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceTerms {
    pub invoice_id: BytesN<32>,
    pub seller: Address,
    pub verifier: Address,
    pub servicer: Address,
    pub platform_treasury: Address,
    pub buyer_payer: Address,
    pub asset: Address,
    pub buyer_commitment: BytesN<32>,
    pub document_commitment: BytesN<32>,
    pub metadata_commitment: BytesN<32>,
    pub invoice_amount: i128,
    pub due_timestamp: u64,
    pub terms_version: u32,
}

#[contractclient(name = "InvoiceContractClient")]
pub trait InvoiceContractInterface {
    fn submit(env: Env, attestation: BytesN<32>);
}
