-- Orders. card_json and customer_json hold the only personal data; they are
-- set to NULL once the order emails are sent, or by the cleanup sweep.
CREATE TABLE orders (
  id                TEXT PRIMARY KEY,             -- ord_xxx or sim_xxx (128 random bits)
  mode              TEXT NOT NULL CHECK (mode IN ('live','test','simulate')),
  status            TEXT NOT NULL CHECK (status IN ('pending','paid','fulfilled','failed','expired')),
  product_id        TEXT NOT NULL,
  amount_agorot     INTEGER NOT NULL,             -- 24000 = 240.00 ILS
  card_json         TEXT,                         -- allergens, language, personal name
  customer_json     TEXT,                         -- name, email, phone, address
  sumit_payment_id  TEXT UNIQUE,
  sumit_document_id TEXT,
  verify_count      INTEGER NOT NULL DEFAULT 0,   -- SUMIT checks spent on this order (max 2)
  attempts          INTEGER NOT NULL DEFAULT 0,   -- fulfillment attempts (max 6)
  lock_until        INTEGER,                      -- fulfillment claim, prevents double sends
  last_error        TEXT,
  created_at        INTEGER NOT NULL,             -- unix seconds
  paid_at           INTEGER,
  fulfilled_at      INTEGER
);

CREATE INDEX orders_status_created ON orders (status, created_at);
CREATE INDEX orders_created        ON orders (created_at);
