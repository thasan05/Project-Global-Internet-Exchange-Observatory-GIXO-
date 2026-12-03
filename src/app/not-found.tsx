import Link from "next/link";

export default function NotFound() {
  return (
    <div className="max-w-xl">
      <h1 className="font-cond text-2xl font-semibold">Not found</h1>
      <p className="mt-2 text-muted">There is no exchange, network or source at this address. It may have been removed from every provider directory.</p>
      <Link href="/exchanges" className="mt-4 inline-block text-recent underline">Browse exchanges</Link>
    </div>
  );
}
