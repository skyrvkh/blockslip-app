#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN, Env,
};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceTerms {
    pub invoice_id: BytesN<32>,
    pub seller: Address,
    pub verifier: Address,
    pub servicer: Address,
    pub platform_treasury: Address,
    /// The wallet bound to the fictional buyer organization. It is public on
    /// chain, unlike the buyer legal identity which remains a commitment.
    pub buyer_payer: Address,
    pub asset: Address,
    pub buyer_commitment: BytesN<32>,
    pub document_commitment: BytesN<32>,
    pub metadata_commitment: BytesN<32>,
    pub invoice_amount: i128,
    pub due_timestamp: u64,
    pub terms_version: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OfferTerms {
    pub funder: Address,
    pub advance_principal: i128,
    pub financing_charge: i128,
    pub platform_fee: i128,
    pub expires_at: u64,
    pub legal_terms_commitment: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Balances {
    pub total_advanced: i128,
    pub total_repaid: i128,
    pub principal_paid: i128,
    pub financing_charge_paid: i128,
    pub platform_fee_paid: i128,
    pub seller_residual_paid: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceCreatedV1 {
    #[topic]
    pub invoice_id: BytesN<32>,
    pub asset: Address,
    pub invoice_amount: i128,
    pub due_timestamp: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OfferMadeV1 {
    #[topic]
    pub invoice_id: BytesN<32>,
    #[topic]
    pub funder: Address,
    pub advance_principal: i128,
    pub financing_charge: i128,
    pub platform_fee: i128,
    pub expires_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OfferAcceptedV1 {
    #[topic]
    pub invoice_id: BytesN<32>,
    #[topic]
    pub seller: Address,
    #[topic]
    pub funder: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdvanceReleasedV1 {
    #[topic]
    pub invoice_id: BytesN<32>,
    #[topic]
    pub funder: Address,
    #[topic]
    pub seller: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RepaymentAllocatedV1 {
    #[topic]
    pub invoice_id: BytesN<32>,
    #[topic]
    pub payer: Address,
    pub accepted: i128,
    pub principal: i128,
    pub financing_charge: i128,
    pub platform_fee: i128,
    pub seller_residual: i128,
    pub cumulative_repaid: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StateChangedV1 {
    #[topic]
    pub invoice_id: BytesN<32>,
    pub previous: InvoiceState,
    pub next: InvoiceState,
}

impl Balances {
    fn zero() -> Self {
        Self {
            total_advanced: 0,
            total_repaid: 0,
            principal_paid: 0,
            financing_charge_paid: 0,
            platform_fee_paid: 0,
            seller_residual_paid: 0,
        }
    }
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum InvoiceState {
    Created,
    Submitted,
    Verified,
    Rejected,
    OfferMade,
    OfferAccepted,
    OfferExpired,
    Advanced,
    PartiallyRepaid,
    PastDue,
    Defaulted,
    Settled,
    Cancelled,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Terms,
    Offer,
    State,
    Balances,
    ReviewCommitment,
    SellerAttestation,
    CancellationCommitment,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ContractError {
    AlreadyInitialized = 1,
    InvalidTerms = 2,
    WrongState = 3,
    InvalidOffer = 4,
    OfferExpired = 5,
    OfferNotExpired = 6,
    DueTimeNotReached = 7,
    InvalidAmount = 8,
    ArithmeticOverflow = 9,
}

#[contract]
pub struct InvoiceContract;

#[contractimpl]
impl InvoiceContract {
    pub fn __constructor(env: Env, terms: InvoiceTerms) -> Result<(), ContractError> {
        if env.storage().instance().has(&DataKey::Terms) {
            return Err(ContractError::AlreadyInitialized);
        }
        if terms.invoice_amount <= 0
            || terms.due_timestamp <= env.ledger().timestamp()
            || terms.terms_version == 0
            || is_zero(&terms.invoice_id)
            || is_zero(&terms.buyer_commitment)
            || is_zero(&terms.document_commitment)
            || is_zero(&terms.metadata_commitment)
            || terms.seller == terms.verifier
            || terms.seller == terms.servicer
            || terms.seller == terms.platform_treasury
            || terms.seller == terms.asset
            || terms.verifier == terms.servicer
            || terms.verifier == terms.platform_treasury
            || terms.verifier == terms.asset
            || terms.servicer == terms.platform_treasury
            || terms.servicer == terms.asset
            || terms.platform_treasury == terms.asset
            || terms.buyer_payer == terms.seller
            || terms.buyer_payer == terms.verifier
            || terms.buyer_payer == terms.servicer
            || terms.buyer_payer == terms.platform_treasury
            || terms.buyer_payer == terms.asset
        {
            return Err(ContractError::InvalidTerms);
        }
        env.storage().instance().set(&DataKey::Terms, &terms);
        env.storage()
            .instance()
            .set(&DataKey::State, &InvoiceState::Created);
        env.storage()
            .instance()
            .set(&DataKey::Balances, &Balances::zero());
        InvoiceCreatedV1 {
            invoice_id: terms.invoice_id.clone(),
            asset: terms.asset.clone(),
            invoice_amount: terms.invoice_amount,
            due_timestamp: terms.due_timestamp,
        }
        .publish(&env);
        Ok(())
    }

    pub fn submit(env: Env, attestation: BytesN<32>) -> Result<(), ContractError> {
        let terms = Self::terms(env.clone());
        terms.seller.require_auth();
        Self::require_state(&env, InvoiceState::Created)?;
        if is_zero(&attestation) {
            return Err(ContractError::InvalidTerms);
        }
        env.storage()
            .instance()
            .set(&DataKey::SellerAttestation, &attestation);
        Self::set_state(&env, InvoiceState::Submitted);
        Ok(())
    }

    pub fn verify(env: Env, review_commitment: BytesN<32>) -> Result<(), ContractError> {
        let terms = Self::terms(env.clone());
        terms.verifier.require_auth();
        Self::require_state(&env, InvoiceState::Submitted)?;
        if is_zero(&review_commitment) {
            return Err(ContractError::InvalidTerms);
        }
        env.storage()
            .instance()
            .set(&DataKey::ReviewCommitment, &review_commitment);
        Self::set_state(&env, InvoiceState::Verified);
        Ok(())
    }

    pub fn reject(env: Env, reason_commitment: BytesN<32>) -> Result<(), ContractError> {
        let terms = Self::terms(env.clone());
        terms.verifier.require_auth();
        Self::require_state(&env, InvoiceState::Submitted)?;
        if is_zero(&reason_commitment) {
            return Err(ContractError::InvalidTerms);
        }
        env.storage()
            .instance()
            .set(&DataKey::ReviewCommitment, &reason_commitment);
        Self::set_state(&env, InvoiceState::Rejected);
        Ok(())
    }

    pub fn cancel(env: Env, reason_commitment: BytesN<32>) -> Result<(), ContractError> {
        let terms = Self::terms(env.clone());
        terms.seller.require_auth();
        Self::require_state(&env, InvoiceState::Verified)?;
        if is_zero(&reason_commitment) {
            return Err(ContractError::InvalidTerms);
        }
        env.storage()
            .instance()
            .set(&DataKey::CancellationCommitment, &reason_commitment);
        Self::set_state(&env, InvoiceState::Cancelled);
        Ok(())
    }

    /// Funder makes an immutable offer. Seller acceptance is a separate
    /// invocation so browser wallets never need co-signing support.
    pub fn make_offer(env: Env, offer: OfferTerms) -> Result<(), ContractError> {
        let terms = Self::terms(env.clone());
        offer.funder.require_auth();
        Self::require_state(&env, InvoiceState::Verified)?;
        let funder_due = offer
            .advance_principal
            .checked_add(offer.financing_charge)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let allocated = funder_due
            .checked_add(offer.platform_fee)
            .ok_or(ContractError::ArithmeticOverflow)?;
        if offer.advance_principal <= 0
            || offer.financing_charge < 0
            || offer.platform_fee < 0
            || offer.advance_principal > terms.invoice_amount
            || allocated > terms.invoice_amount
            || offer.expires_at <= env.ledger().timestamp()
            || offer.expires_at >= terms.due_timestamp
            || offer.funder == terms.seller
            || is_zero(&offer.legal_terms_commitment)
        {
            return Err(ContractError::InvalidOffer);
        }
        env.storage().instance().set(&DataKey::Offer, &offer);
        OfferMadeV1 {
            invoice_id: terms.invoice_id,
            funder: offer.funder.clone(),
            advance_principal: offer.advance_principal,
            financing_charge: offer.financing_charge,
            platform_fee: offer.platform_fee,
            expires_at: offer.expires_at,
        }
        .publish(&env);
        Self::set_state(&env, InvoiceState::OfferMade);
        Ok(())
    }

    pub fn accept_offer(env: Env) -> Result<(), ContractError> {
        let terms = Self::terms(env.clone());
        terms.seller.require_auth();
        Self::require_state(&env, InvoiceState::OfferMade)?;
        let offer = Self::offer(env.clone()).ok_or(ContractError::InvalidOffer)?;
        if env.ledger().timestamp() > offer.expires_at {
            return Err(ContractError::OfferExpired);
        }
        OfferAcceptedV1 {
            invoice_id: terms.invoice_id,
            seller: terms.seller,
            funder: offer.funder,
        }
        .publish(&env);
        Self::set_state(&env, InvoiceState::OfferAccepted);
        Ok(())
    }

    pub fn mark_offer_expired(env: Env) -> Result<(), ContractError> {
        Self::require_state(&env, InvoiceState::OfferMade)?;
        let offer = Self::offer(env.clone()).ok_or(ContractError::InvalidOffer)?;
        if env.ledger().timestamp() <= offer.expires_at {
            return Err(ContractError::OfferNotExpired);
        }
        Self::set_state(&env, InvoiceState::OfferExpired);
        Ok(())
    }

    pub fn fund_and_advance(env: Env) -> Result<(), ContractError> {
        Self::require_state(&env, InvoiceState::OfferAccepted)?;
        let terms = Self::terms(env.clone());
        let offer = Self::offer(env.clone()).ok_or(ContractError::InvalidOffer)?;
        offer.funder.require_auth();
        if env.ledger().timestamp() > offer.expires_at {
            return Err(ContractError::OfferExpired);
        }
        token::Client::new(&env, &terms.asset).transfer(
            &offer.funder,
            &terms.seller,
            &offer.advance_principal,
        );
        let mut balances = Self::balances(env.clone());
        balances.total_advanced = offer.advance_principal;
        env.storage().instance().set(&DataKey::Balances, &balances);
        AdvanceReleasedV1 {
            invoice_id: terms.invoice_id,
            funder: offer.funder,
            seller: terms.seller,
            amount: offer.advance_principal,
        }
        .publish(&env);
        Self::set_state(&env, InvoiceState::Advanced);
        Ok(())
    }

    pub fn repay_and_distribute(env: Env, requested_amount: i128) -> Result<i128, ContractError> {
        let state = Self::state(env.clone());
        if state != InvoiceState::Advanced
            && state != InvoiceState::PartiallyRepaid
            && state != InvoiceState::PastDue
            && state != InvoiceState::Defaulted
        {
            return Err(ContractError::WrongState);
        }
        if requested_amount <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        let terms = Self::terms(env.clone());
        terms.buyer_payer.require_auth();
        let offer = Self::offer(env.clone()).ok_or(ContractError::InvalidOffer)?;
        let mut balances = Self::balances(env.clone());
        let outstanding = terms
            .invoice_amount
            .checked_sub(balances.total_repaid)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let accepted = if requested_amount < outstanding {
            requested_amount
        } else {
            outstanding
        };
        if accepted <= 0 {
            return Err(ContractError::InvalidAmount);
        }

        let principal_remaining = offer
            .advance_principal
            .checked_sub(balances.principal_paid)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let principal = min(accepted, principal_remaining);
        let after_principal = accepted
            .checked_sub(principal)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let charge_remaining = offer
            .financing_charge
            .checked_sub(balances.financing_charge_paid)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let charge = min(after_principal, charge_remaining);
        let after_charge = after_principal
            .checked_sub(charge)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let fee_remaining = offer
            .platform_fee
            .checked_sub(balances.platform_fee_paid)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let fee = min(after_charge, fee_remaining);
        let seller = after_charge
            .checked_sub(fee)
            .ok_or(ContractError::ArithmeticOverflow)?;

        let token = token::Client::new(&env, &terms.asset);
        if principal + charge > 0 {
            token.transfer(&terms.buyer_payer, &offer.funder, &(principal + charge));
        }
        if fee > 0 {
            token.transfer(&terms.buyer_payer, &terms.platform_treasury, &fee);
        }
        if seller > 0 {
            token.transfer(&terms.buyer_payer, &terms.seller, &seller);
        }

        balances.total_repaid = balances
            .total_repaid
            .checked_add(accepted)
            .ok_or(ContractError::ArithmeticOverflow)?;
        balances.principal_paid = balances
            .principal_paid
            .checked_add(principal)
            .ok_or(ContractError::ArithmeticOverflow)?;
        balances.financing_charge_paid = balances
            .financing_charge_paid
            .checked_add(charge)
            .ok_or(ContractError::ArithmeticOverflow)?;
        balances.platform_fee_paid = balances
            .platform_fee_paid
            .checked_add(fee)
            .ok_or(ContractError::ArithmeticOverflow)?;
        balances.seller_residual_paid = balances
            .seller_residual_paid
            .checked_add(seller)
            .ok_or(ContractError::ArithmeticOverflow)?;
        env.storage().instance().set(&DataKey::Balances, &balances);
        RepaymentAllocatedV1 {
            invoice_id: terms.invoice_id,
            payer: terms.buyer_payer,
            accepted,
            principal,
            financing_charge: charge,
            platform_fee: fee,
            seller_residual: seller,
            cumulative_repaid: balances.total_repaid,
        }
        .publish(&env);
        if balances.total_repaid == terms.invoice_amount {
            Self::set_state(&env, InvoiceState::Settled);
        } else if state == InvoiceState::Advanced || state == InvoiceState::PartiallyRepaid {
            Self::set_state(&env, InvoiceState::PartiallyRepaid);
        }
        Ok(accepted)
    }

    pub fn mark_past_due(env: Env) -> Result<(), ContractError> {
        let state = Self::state(env.clone());
        if state != InvoiceState::Advanced && state != InvoiceState::PartiallyRepaid {
            return Err(ContractError::WrongState);
        }
        let terms = Self::terms(env.clone());
        if env.ledger().timestamp() <= terms.due_timestamp {
            return Err(ContractError::DueTimeNotReached);
        }
        Self::set_state(&env, InvoiceState::PastDue);
        Ok(())
    }

    pub fn mark_default(env: Env, reason_commitment: BytesN<32>) -> Result<(), ContractError> {
        let terms = Self::terms(env.clone());
        terms.servicer.require_auth();
        Self::require_state(&env, InvoiceState::PastDue)?;
        if is_zero(&reason_commitment) {
            return Err(ContractError::InvalidTerms);
        }
        env.storage()
            .instance()
            .set(&DataKey::ReviewCommitment, &reason_commitment);
        Self::set_state(&env, InvoiceState::Defaulted);
        Ok(())
    }

    pub fn get_terms(env: Env) -> InvoiceTerms {
        Self::terms(env)
    }

    pub fn get_offer(env: Env) -> Option<OfferTerms> {
        Self::offer(env)
    }

    pub fn get_state(env: Env) -> (InvoiceState, Balances) {
        (Self::state(env.clone()), Self::balances(env))
    }

    fn terms(env: Env) -> InvoiceTerms {
        env.storage().instance().get(&DataKey::Terms).unwrap()
    }

    fn offer(env: Env) -> Option<OfferTerms> {
        env.storage().instance().get(&DataKey::Offer)
    }

    fn state(env: Env) -> InvoiceState {
        env.storage().instance().get(&DataKey::State).unwrap()
    }

    fn balances(env: Env) -> Balances {
        env.storage().instance().get(&DataKey::Balances).unwrap()
    }

    fn require_state(env: &Env, expected: InvoiceState) -> Result<(), ContractError> {
        if Self::state(env.clone()) != expected {
            return Err(ContractError::WrongState);
        }
        Ok(())
    }

    fn set_state(env: &Env, next: InvoiceState) {
        let previous = Self::state(env.clone());
        env.storage().instance().set(&DataKey::State, &next);
        let terms = Self::terms(env.clone());
        StateChangedV1 {
            invoice_id: terms.invoice_id,
            previous,
            next,
        }
        .publish(env);
    }
}

fn min(left: i128, right: i128) -> i128 {
    if left < right {
        left
    } else {
        right
    }
}

fn is_zero(value: &BytesN<32>) -> bool {
    value.to_array() == [0; 32]
}

#[cfg(test)]
mod test;
