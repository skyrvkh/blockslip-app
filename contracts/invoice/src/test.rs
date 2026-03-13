#![cfg(test)]

extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token, Address, BytesN, Env,
};

struct Fixture {
    env: Env,
    client: InvoiceContractClient<'static>,
    seller: Address,
    servicer: Address,
    treasury: Address,
    funder: Address,
    payer: Address,
    token: token::Client<'static>,
    token_admin: token::StellarAssetClient<'static>,
}

impl Fixture {
    fn new() -> Self {
        let env = Env::default();
        env.ledger().set_timestamp(1_000);
        env.mock_all_auths();
        let seller = Address::generate(&env);
        let verifier = Address::generate(&env);
        let servicer = Address::generate(&env);
        let treasury = Address::generate(&env);
        let funder = Address::generate(&env);
        let payer = Address::generate(&env);
        let asset_admin = Address::generate(&env);
        let stellar_asset = env.register_stellar_asset_contract_v2(asset_admin);
        let asset = stellar_asset.address();
        let contract_id = env.register(
            InvoiceContract,
            InvoiceContractArgs::__constructor(&InvoiceTerms {
                invoice_id: BytesN::from_array(&env, &[1; 32]),
                seller: seller.clone(),
                verifier: verifier.clone(),
                servicer: servicer.clone(),
                platform_treasury: treasury.clone(),
                buyer_payer: payer.clone(),
                asset: asset.clone(),
                buyer_commitment: BytesN::from_array(&env, &[2; 32]),
                document_commitment: BytesN::from_array(&env, &[3; 32]),
                metadata_commitment: BytesN::from_array(&env, &[4; 32]),
                invoice_amount: 1_000,
                due_timestamp: 4_000,
                terms_version: 1,
            }),
        );
        let client = InvoiceContractClient::new(&env, &contract_id);
        let token = token::Client::new(&env, &asset);
        let token_admin = token::StellarAssetClient::new(&env, &asset);
        Self {
            env,
            client,
            seller,
            servicer,
            treasury,
            funder,
            payer,
            token,
            token_admin,
        }
    }

    fn advance_to_verified(&self) {
        self.client.submit(&BytesN::from_array(&self.env, &[5; 32]));
        self.client.verify(&BytesN::from_array(&self.env, &[6; 32]));
    }

    fn make_and_accept_canonical_offer(&self) {
        self.client.make_offer(&OfferTerms {
            funder: self.funder.clone(),
            advance_principal: 800,
            financing_charge: 100,
            platform_fee: 20,
            expires_at: 2_000,
            legal_terms_commitment: BytesN::from_array(&self.env, &[7; 32]),
        });
        self.client.accept_offer();
    }

    fn fund(&self) {
        self.token_admin.mint(&self.funder, &800);
        self.client.fund_and_advance();
    }
}

#[test]
fn canonical_funding_and_partial_repayment_waterfall_is_exact() {
    let fixture = Fixture::new();
    fixture.advance_to_verified();
    fixture.make_and_accept_canonical_offer();
    fixture.fund();

    assert_eq!(fixture.token.balance(&fixture.funder), 0);
    assert_eq!(fixture.token.balance(&fixture.seller), 800);
    assert_eq!(fixture.client.get_state().0, InvoiceState::Advanced);

    fixture.token_admin.mint(&fixture.payer, &1_000);
    assert_eq!(
        fixture.client.repay_and_distribute(&500),
        500
    );
    let (state, balances) = fixture.client.get_state();
    assert_eq!(state, InvoiceState::PartiallyRepaid);
    assert_eq!(balances.principal_paid, 500);
    assert_eq!(balances.financing_charge_paid, 0);
    assert_eq!(balances.platform_fee_paid, 0);
    assert_eq!(balances.seller_residual_paid, 0);
    assert_eq!(fixture.token.balance(&fixture.funder), 500);

    assert_eq!(
        fixture.client.repay_and_distribute(&500),
        500
    );
    let (state, balances) = fixture.client.get_state();
    assert_eq!(state, InvoiceState::Settled);
    assert_eq!(balances.total_advanced, 800);
    assert_eq!(balances.total_repaid, 1_000);
    assert_eq!(balances.principal_paid, 800);
    assert_eq!(balances.financing_charge_paid, 100);
    assert_eq!(balances.platform_fee_paid, 20);
    assert_eq!(balances.seller_residual_paid, 80);
    assert_eq!(fixture.token.balance(&fixture.funder), 900);
    assert_eq!(fixture.token.balance(&fixture.treasury), 20);
    assert_eq!(fixture.token.balance(&fixture.seller), 880);
    assert_eq!(fixture.token.balance(&fixture.payer), 0);
}

#[test]
fn repayment_is_capped_at_the_invoice_and_leaves_excess_with_payer() {
    let fixture = Fixture::new();
    fixture.advance_to_verified();
    fixture.make_and_accept_canonical_offer();
    fixture.fund();
    fixture.token_admin.mint(&fixture.payer, &1_100);

    assert_eq!(
        fixture.client.repay_and_distribute(&1_100),
        1_000
    );
    assert_eq!(fixture.token.balance(&fixture.payer), 100);
    assert_eq!(fixture.client.get_state().0, InvoiceState::Settled);
}

#[test]
fn expired_offer_cannot_move_tokens() {
    let fixture = Fixture::new();
    fixture.advance_to_verified();
    fixture.client.make_offer(&OfferTerms {
        funder: fixture.funder.clone(),
        advance_principal: 800,
        financing_charge: 100,
        platform_fee: 20,
        expires_at: 2_000,
        legal_terms_commitment: BytesN::from_array(&fixture.env, &[7; 32]),
    });
    fixture.token_admin.mint(&fixture.funder, &800);
    fixture.env.ledger().set_timestamp(2_001);

    assert!(fixture.client.try_fund_and_advance().is_err());
    assert_eq!(fixture.token.balance(&fixture.funder), 800);
    assert_eq!(fixture.token.balance(&fixture.seller), 0);
    fixture.client.mark_offer_expired();
    assert_eq!(fixture.client.get_state().0, InvoiceState::OfferExpired);
}

#[test]
fn offer_economics_cannot_make_seller_residual_negative() {
    let fixture = Fixture::new();
    fixture.advance_to_verified();
    let invalid = OfferTerms {
        funder: fixture.funder.clone(),
        advance_principal: 800,
        financing_charge: 150,
        platform_fee: 100,
        expires_at: 2_000,
        legal_terms_commitment: BytesN::from_array(&fixture.env, &[7; 32]),
    };

    assert!(fixture.client.try_make_offer(&invalid).is_err());
    assert_eq!(fixture.client.get_state().0, InvoiceState::Verified);
}

#[test]
fn past_due_and_default_classification_preserve_repayment() {
    let fixture = Fixture::new();
    fixture.advance_to_verified();
    fixture.make_and_accept_canonical_offer();
    fixture.fund();
    fixture.env.ledger().set_timestamp(4_001);
    fixture.client.mark_past_due();
    fixture
        .client
        .mark_default(&BytesN::from_array(&fixture.env, &[8; 32]));
    assert_eq!(fixture.client.get_state().0, InvoiceState::Defaulted);

    fixture.token_admin.mint(&fixture.payer, &1_000);
    fixture.client.repay_and_distribute(&1_000);
    assert_eq!(fixture.client.get_state().0, InvoiceState::Settled);
}

#[test]
fn state_changing_calls_record_expected_authorizers() {
    let fixture = Fixture::new();
    fixture.advance_to_verified();
    fixture.client.make_offer(&OfferTerms {
        funder: fixture.funder.clone(),
        advance_principal: 800,
        financing_charge: 100,
        platform_fee: 20,
        expires_at: 2_000,
        legal_terms_commitment: BytesN::from_array(&fixture.env, &[7; 32]),
    });
    let offer_addresses: std::vec::Vec<Address> = fixture
        .env
        .auths()
        .into_iter()
        .map(|(address, _)| address)
        .collect();
    assert!(offer_addresses.contains(&fixture.funder));
    assert!(!offer_addresses.contains(&fixture.seller));

    fixture.client.accept_offer();
    let acceptance_addresses: std::vec::Vec<Address> = fixture
        .env
        .auths()
        .into_iter()
        .map(|(address, _)| address)
        .collect();
    assert!(acceptance_addresses.contains(&fixture.seller));
    assert!(!acceptance_addresses.contains(&fixture.servicer));
}

#[test]
fn seller_can_cancel_only_before_an_offer_is_bound() {
    let fixture = Fixture::new();
    fixture.advance_to_verified();
    fixture
        .client
        .cancel(&BytesN::from_array(&fixture.env, &[9; 32]));
    assert_eq!(fixture.client.get_state().0, InvoiceState::Cancelled);
    assert!(fixture
        .client
        .try_make_offer(&OfferTerms {
            funder: fixture.funder.clone(),
            advance_principal: 800,
            financing_charge: 100,
            platform_fee: 20,
            expires_at: 2_000,
            legal_terms_commitment: BytesN::from_array(&fixture.env, &[7; 32]),
        })
        .is_err());
}

#[test]
fn calls_fail_without_required_address_authorization() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000);
    let seller = Address::generate(&env);
    let contract_id = env.register(
        InvoiceContract,
        InvoiceContractArgs::__constructor(&InvoiceTerms {
            invoice_id: BytesN::from_array(&env, &[1; 32]),
            seller: seller.clone(),
            verifier: Address::generate(&env),
            servicer: Address::generate(&env),
            platform_treasury: Address::generate(&env),
            buyer_payer: Address::generate(&env),
            asset: Address::generate(&env),
            buyer_commitment: BytesN::from_array(&env, &[2; 32]),
            document_commitment: BytesN::from_array(&env, &[3; 32]),
            metadata_commitment: BytesN::from_array(&env, &[4; 32]),
            invoice_amount: 1_000,
            due_timestamp: 4_000,
            terms_version: 1,
        }),
    );
    let client = InvoiceContractClient::new(&env, &contract_id);
    assert!(client
        .try_submit(&BytesN::from_array(&env, &[5; 32]))
        .is_err());
    assert_eq!(client.get_state().0, InvoiceState::Created);
}

#[test]
fn zero_commitments_are_rejected_without_state_change() {
    let fixture = Fixture::new();
    assert!(fixture
        .client
        .try_submit(&BytesN::from_array(&fixture.env, &[0; 32]))
        .is_err());
    assert_eq!(fixture.client.get_state().0, InvoiceState::Created);
}
