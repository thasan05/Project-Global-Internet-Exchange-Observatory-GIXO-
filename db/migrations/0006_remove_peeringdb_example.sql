-- PeeringDB publishes a sample record, "PeeringDB Example IX" in Example Town, inside its live data.
-- It was imported as if it were an exchange. The adapter now skips it; this removes the stored copy.
delete from exchanges e
where e.name ilike 'PeeringDB Example%'
  and exists (select 1 from exchange_source_refs r where r.exchange_id = e.id and r.provider = 'peeringdb');
