#![no_std]

use blockslips_invoice_interface::{InvoiceContractClient, InvoiceTerms};
use soroban_sdk::{contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FactoryConfig {
    pub invoice_wasm_hash: BytesN<32>,
    pub version: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceDeployedV1 {
    #[topic]
    pub invoice_id: BytesN<32>,
    #[topic]
    pub invoice_contract: Address,
    pub factory_version: u32,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum FactoryError {
    AlreadyInitialized = 1,
    InvalidConfig = 2,
}

#[contract]
pub struct InvoiceFactory;

#[contractimpl]
impl InvoiceFactory {
    pub fn __constructor(env: Env, config: FactoryConfig) -> Result<(), FactoryError> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(FactoryError::AlreadyInitialized);
        }
        if config.version == 0 || config.invoice_wasm_hash.to_array() == [0; 32] {
            return Err(FactoryError::InvalidConfig);
        }
        env.storage().instance().set(&DataKey::Config, &config);
        Ok(())
    }

    /// Deploys the child at an address derived from the immutable invoice id,
    /// then submits it in the same invocation. A seller only ever authorizes
    /// their own transaction; no platform key is involved.
    pub fn create_and_submit(
        env: Env,
        terms: InvoiceTerms,
        seller_attestation: BytesN<32>,
    ) -> Address {
        terms.seller.require_auth();
        let config: FactoryConfig = env.storage().instance().get(&DataKey::Config).unwrap();
        let deployed = env
            .deployer()
            .with_current_contract(terms.invoice_id.clone())
            .deploy_v2(config.invoice_wasm_hash, (terms.clone(),));
        InvoiceContractClient::new(&env, &deployed).submit(&seller_attestation);
        InvoiceDeployedV1 {
            invoice_id: terms.invoice_id,
            invoice_contract: deployed.clone(),
            factory_version: config.version,
        }
        .publish(&env);
        deployed
    }

    pub fn get_config(env: Env) -> FactoryConfig {
        env.storage().instance().get(&DataKey::Config).unwrap()
    }

    pub fn predict_invoice_address(env: Env, invoice_id: BytesN<32>) -> Address {
        env.deployer().with_current_contract(invoice_id).deployed_address()
    }
}
