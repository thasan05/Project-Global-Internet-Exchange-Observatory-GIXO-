-- Read-time freshness enforcement.
-- exchanges.status is written by the ingestion worker. If the worker stops, a stored LIVE would
-- otherwise stay LIVE forever. Every read path uses this view instead, which downgrades a stored
-- status whose newest real sample has aged past the thresholds in src/lib/ingestion/freshness.ts:
--   LIVE   -> RECENT     once latest_traffic_at is older than 30 minutes
--   LIVE/RECENT -> HISTORICAL once latest_traffic_at is older than 45 days (the longest RECENT window, PCH)
-- It only ever downgrades; it never upgrades anything to LIVE.
-- `status` in the view is the effective status; `stored_status` is what the worker last wrote.
create view exchanges_now as
select e.id, e.slug, e.name, e.name_long, e.operator_name, e.country, e.city, e.region,
       e.latitude, e.longitude, e.coord_source, e.website, e.url_stats,
       case
         when e.status in ('LIVE', 'RECENT') and (e.latest_traffic_at is null or e.latest_traffic_at < now() - interval '45 days') then 'HISTORICAL'
         when e.status = 'LIVE' and (e.latest_traffic_at is null or e.latest_traffic_at < now() - interval '30 minutes') then 'RECENT'
         else e.status
       end as status,
       case
         when e.status = 'LIVE' and (e.latest_traffic_at is null or e.latest_traffic_at < now() - interval '30 minutes')
           then 'stored as LIVE, but the newest sample is older than 30 minutes (ingestion may be delayed); ' || coalesce(e.status_reason, '')
         when e.status = 'RECENT' and (e.latest_traffic_at is null or e.latest_traffic_at < now() - interval '45 days')
           then 'stored as RECENT, but the newest sample is older than 45 days; ' || coalesce(e.status_reason, '')
         else e.status_reason
       end as status_reason,
       e.status_updated_at, e.latest_traffic_at, e.primary_source, e.created_at, e.updated_at,
       e.status as stored_status
from exchanges e;
