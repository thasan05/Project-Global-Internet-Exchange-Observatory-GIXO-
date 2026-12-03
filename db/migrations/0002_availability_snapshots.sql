-- Daily count of exchanges per region and availability status, so the number of publicly
-- observable IXPs can be tracked over time (history starts at first ingestion; never backfilled).
create table availability_snapshots (
  day     date not null,
  region  text not null,          -- region name or 'Unknown'
  status  text not null,
  count   integer not null,
  primary key (day, region, status)
);
