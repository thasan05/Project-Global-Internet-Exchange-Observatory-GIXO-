-- Make UTC the database default so every new backend starts in UTC, including connections through
-- a transaction-mode pooler (Neon's -pooler endpoint), where a per-session SET does not persist.
-- GIXO stores timestamptz throughout; the session time zone matters for ::date casts and date_trunc
-- in aggregation and reporting queries.
do $$
begin
  execute format('alter database %I set timezone to %L', current_database(), 'UTC');
end
$$;
