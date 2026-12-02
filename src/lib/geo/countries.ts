/**
 * Country and region helpers. Country names come from the runtime's ICU data
 * (Intl.DisplayNames) so no hand-maintained name table is needed.
 */
export const REGIONS = [
  "Asia Pacific",
  "Europe",
  "North America",
  "South America",
  "Africa",
  "Middle East",
  "Oceania",
] as const;
export type Region = (typeof REGIONS)[number];

const REGION_CODES: Record<Region, string> = {
  "Middle East": "AE BH IL IQ IR JO KW LB OM PS QA SA SY YE",
  Oceania: "AU NZ FJ PG SB VU NC PF WS TO KI TV NR MH FM PW CK NU GU MP AS WF TK NF PN",
  "North America":
    "US CA MX GT BZ SV HN NI CR PA CU JM HT DO PR BS BB TT AG DM GD KN LC VC KY BM TC VG VI AW CW SX BQ MF BL GP MQ AI MS GL PM UM",
  "South America": "AR BO BR CL CO EC GY PY PE SR UY VE GF FK GS",
  Africa:
    "DZ AO BJ BW BF BI CV CM CF TD KM CD CG CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU YT MA MZ NA NE NG RE RW SH ST SN SC SL SO ZA SS SD TZ TG TN UG EH ZM ZW",
  Europe:
    "AL AD AT BY BE BA BG HR CY CZ DK EE FO FI FR DE GI GR GG HU IS IE IM IT JE XK LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SJ SE CH UA GB VA AX TR GE AM AZ",
  "Asia Pacific":
    "AF BD BT BN KH CN HK MO IN ID JP KZ KG LA MY MV MN MM NP KP KR PK PH SG LK TW TJ TH TL TM UZ VN IO CX CC",
};

const CODE_TO_REGION = new Map<string, Region>();
for (const r of REGIONS) for (const c of REGION_CODES[r].split(/\s+/)) CODE_TO_REGION.set(c, r);

/** PeeringDB `region_continent` values → GIXO region. */
const PDB_REGION: Record<string, Region> = {
  "North America": "North America",
  "Asia Pacific": "Asia Pacific",
  Europe: "Europe",
  "South America": "South America",
  Africa: "Africa",
  Australia: "Oceania",
  "Middle East": "Middle East",
};

export function regionFor(countryIso2: string | null | undefined, pdbRegion?: string | null): Region | null {
  if (pdbRegion && PDB_REGION[pdbRegion]) return PDB_REGION[pdbRegion];
  if (!countryIso2) return null;
  return CODE_TO_REGION.get(countryIso2.toUpperCase()) ?? null;
}

let displayNames: Intl.DisplayNames | null = null;
function dn(): Intl.DisplayNames {
  displayNames ??= new Intl.DisplayNames(["en"], { type: "region" });
  return displayNames;
}

export function countryName(iso2: string | null | undefined): string | null {
  if (!iso2) return null;
  try {
    const n = dn().of(iso2.toUpperCase());
    return n && n !== iso2.toUpperCase() ? n : iso2.toUpperCase();
  } catch {
    return iso2.toUpperCase();
  }
}

function simplify(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Provider spellings that differ from ICU's English names.
const COUNTRY_ALIASES: Record<string, string> = {
  "united states of america": "US",
  usa: "US",
  "united kingdom of great britain and northern ireland": "GB",
  uk: "GB",
  "russian federation": "RU",
  "korea republic of": "KR",
  "republic of korea": "KR",
  "korea south": "KR",
  "korea democratic people s republic of": "KP",
  "viet nam": "VN",
  "iran islamic republic of": "IR",
  "tanzania united republic of": "TZ",
  "bolivia plurinational state of": "BO",
  "venezuela bolivarian republic of": "VE",
  "moldova republic of": "MD",
  "lao people s democratic republic": "LA",
  "syrian arab republic": "SY",
  "congo the democratic republic of the": "CD",
  "democratic republic of the congo": "CD",
  "congo democratic republic of": "CD",
  "republic of the congo": "CG",
  "cote d ivoire": "CI",
  "ivory coast": "CI",
  "czech republic": "CZ",
  macedonia: "MK",
  "macedonia the former yugoslav republic of": "MK",
  swaziland: "SZ",
  "cape verde": "CV",
  "palestine state of": "PS",
  palestine: "PS",
  "taiwan province of china": "TW",
  "hong kong sar china": "HK",
  "macao sar china": "MO",
  burma: "MM",
  "east timor": "TL",
  turkiye: "TR",
  "brunei darussalam": "BN",
  "micronesia federated states of": "FM",
  "saint martin": "MF",
  "sint maarten": "SX",
  curacao: "CW",
  "the bahamas": "BS",
  "the gambia": "GM",
  "the netherlands": "NL",
};

let nameToCode: Map<string, string> | null = null;

/** Map an English country name (or ISO2 code) to ISO 3166-1 alpha-2. Returns null when unknown. */
export function countryCode(nameOrCode: string | null | undefined): string | null {
  if (!nameOrCode) return null;
  const raw = nameOrCode.trim();
  if (/^[A-Za-z]{2}$/.test(raw)) {
    const up = raw.toUpperCase();
    return CODE_TO_REGION.has(up) || countryName(up) !== up ? up : null;
  }
  if (!nameToCode) {
    nameToCode = new Map();
    for (let a = 65; a <= 90; a++)
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        const name = countryName(code);
        if (name && name !== code) nameToCode.set(simplify(name), code);
      }
  }
  const key = simplify(raw);
  return COUNTRY_ALIASES[key] ?? nameToCode.get(key) ?? null;
}

export { simplify as simplifyText };
