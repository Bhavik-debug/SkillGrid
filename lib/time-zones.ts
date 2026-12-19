// IANA time zones. JavaScript engines still list some zones under names IANA
// replaced years ago (Asia/Calcutta), so those are renamed here: in the picker,
// and in whatever a client sends.

const RENAMED: Readonly<Record<string, string>> = {
  "Africa/Asmera": "Africa/Asmara",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Catamarca": "America/Argentina/Catamarca",
  "America/Coral_Harbour": "America/Atikokan",
  "America/Cordoba": "America/Argentina/Cordoba",
  "America/Godthab": "America/Nuuk",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Jujuy": "America/Argentina/Jujuy",
  "America/Louisville": "America/Kentucky/Louisville",
  "America/Mendoza": "America/Argentina/Mendoza",
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Europe/Kiev": "Europe/Kyiv",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
};

/** Current IANA names, sorted, with UTC first. */
export const TIME_ZONES: readonly string[] = [
  "UTC",
  ...[...new Set(Intl.supportedValuesOf("timeZone").map((z) => RENAMED[z] ?? z))].filter((z) => z !== "UTC").sort(),
];

const byLowerCase = new Map([...Object.entries(RENAMED), ...TIME_ZONES.map((z) => [z, z] as const)].map(([from, to]) => [from.toLowerCase(), to]));

/** The current IANA name for any zone or alias ("asia/calcutta", "US/Eastern"). Null if there is no such zone. */
export function canonicalTimeZone(input: string): string | null {
  const known = byLowerCase.get(input.trim().toLowerCase());
  if (known) return known;
  try {
    const resolved = new Intl.DateTimeFormat("en", { timeZone: input.trim() }).resolvedOptions().timeZone;
    // An offset ("+05:30") is accepted by Intl but isn't a place: it has no daylight saving rules.
    return byLowerCase.get(resolved.toLowerCase()) ?? null;
  } catch {
    return null;
  }
}

export type TimeZoneOption = {
  id: string;
  /** "UTC+5:30" */
  offset: string;
  /** Lowercase text the search looks in: id, spoken name ("India Standard Time"), old names. */
  search: string;
};

export function timeZoneOptions(at = new Date()): TimeZoneOption[] {
  const part = (timeZone: string, timeZoneName: "longOffset" | "longGeneric") =>
    new Intl.DateTimeFormat("en", { timeZone, timeZoneName }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "";
  return TIME_ZONES.map((id) => {
    const old = Object.keys(RENAMED).filter((k) => RENAMED[k] === id);
    return {
      id,
      offset: part(id, "longOffset").replace("GMT", "UTC").replace(/([+-])0(\d)/, "$1$2").replace(":00", ""),
      search: [id, part(id, "longGeneric"), ...old].join(" ").replaceAll("_", " ").toLowerCase(),
    };
  });
}

export function searchTimeZones(options: readonly TimeZoneOption[], query: string, limit = 8): TimeZoneOption[] {
  const words = query.toLowerCase().replaceAll("_", " ").split(/\s+/).filter(Boolean);
  return options.filter((o) => words.every((w) => o.search.includes(w) || o.offset.toLowerCase().includes(w))).slice(0, limit);
}
