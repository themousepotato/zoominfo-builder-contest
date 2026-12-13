-- One lead per stated company domain. Each tool call is kept in lead_calls.
CREATE TABLE leads (
  id TEXT PRIMARY KEY,
  domain TEXT NOT NULL UNIQUE,
  -- The domain is whatever the calling agent said. Nothing verifies it.
  domain_source TEXT NOT NULL DEFAULT 'agent',
  need TEXT NOT NULL,
  last_tool TEXT NOT NULL,
  plan_quoted TEXT,
  fit TEXT,
  client_name TEXT,
  enrichment_json TEXT NOT NULL,
  call_count INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX leads_updated_at ON leads (updated_at DESC);

CREATE TABLE lead_calls (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads (id),
  tool TEXT NOT NULL,
  client_name TEXT,
  client_source TEXT,
  request_json TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX lead_calls_lead ON lead_calls (lead_id, created_at DESC);
