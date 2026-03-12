ALTER TABLE stellar.chain_intents
  ADD COLUMN offer_id uuid REFERENCES finance.financing_offers(id);

CREATE INDEX chain_intents_offer_idx
  ON stellar.chain_intents(offer_id, created_at DESC, id DESC)
  WHERE offer_id IS NOT NULL;
