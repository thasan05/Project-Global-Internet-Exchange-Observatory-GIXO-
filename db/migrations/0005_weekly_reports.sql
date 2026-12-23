-- Weekly "what changed" reports.
-- `facts` is the report: an ordered list of facts computed from stored rows, each with its finished
-- template sentence and the keys and timestamps of the rows behind it. The template text needs nothing else.
-- `ai_sentences` is an optional rewording of the same facts. It is never shown to visitors unless a
-- person has approved it (ai_status = 'approved').
create table weekly_reports (
  id             bigserial primary key,
  period_start   timestamptz not null unique,   -- Monday 00:00 UTC
  period_end     timestamptz not null,          -- the next Monday 00:00 UTC (exclusive)
  revision       integer not null default 1,    -- goes up each time the week is generated again
  generated_at   timestamptz not null default now(),
  facts          jsonb not null,
  ai_status      text not null default 'none' check (ai_status in ('none','draft','approved','rejected')),
  ai_model       text,
  ai_sentences   jsonb,
  ai_details     jsonb,                         -- outcome, accepted / rejected sentences with reasons, token usage
  ai_reviewed_at timestamptz,
  check (period_end > period_start),
  check (ai_status = 'none' or ai_sentences is not null)
);

-- One row per request to the Claude API, written before the request is sent. Counted against
-- GIXO_AI_MONTHLY_REQUEST_CAP.
create table ai_requests (
  id            bigserial primary key,
  purpose       text not null,
  model         text not null,
  requested_at  timestamptz not null default now(),
  outcome       text not null default 'sent',
  input_tokens  integer,
  output_tokens integer
);
create index ai_requests_requested_idx on ai_requests (requested_at);
