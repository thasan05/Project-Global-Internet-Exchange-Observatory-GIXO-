import { simplifyText } from "../geo/countries";

/** Normalised form used for strict exact-match comparisons (not fuzzy matching). */
export function normalizeName(name: string | null | undefined): string {
  if (!name) return "";
  return simplifyText(name)
    .replace(/\binternet exchange point\b/g, "ix")
    .replace(/\binternet exchange\b/g, "ix")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeCity(city: string | null | undefined): string {
  return city ? simplifyText(city) : "";
}

/** Registrable-ish host of a URL, without www. Null for unparsable input. */
export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.includes("://") ? url : `https://${url}`);
    return u.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function slugify(name: string, suffix: string | number): string {
  const base = simplifyText(name).replace(/\s+/g, "-").slice(0, 60).replace(/-+$/, "");
  return `${base || "ix"}-${suffix}`;
}
