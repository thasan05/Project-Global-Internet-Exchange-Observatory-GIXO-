import { MapExplorer } from "@/components/MapExplorer";
import { NotConfigured, PageHeader } from "@/components/ui";
import { countryName } from "@/lib/geo/countries";
import { getMapPoints } from "@/lib/queries";
import { withDb } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Global map" };

export default async function MapPage() {
  const data = await withDb(getMapPoints);
  const countryNames: Record<string, string> = {};
  for (const p of data?.points ?? [])
    if (p.country && !countryNames[p.country])
      countryNames[p.country] = countryName(p.country) ?? p.country;
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader
        title="Global map"
        lede="Exchange locations from PeeringDB facilities (centroid of the exchange's in-city facilities) or, where none exist, PCH coordinates. Markers show where exchanges are, not how traffic flows between them."
      />
      {data ? (
        <MapExplorer
          points={data.points}
          withoutCoordinates={data.withoutCoordinates}
          countryNames={countryNames}
        />
      ) : (
        <NotConfigured />
      )}
    </div>
  );
}
