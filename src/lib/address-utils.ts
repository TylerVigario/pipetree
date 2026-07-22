/** Shorten canonical street names to abbreviated forms */
export function shortenStreet(street: string): string {
  return street
    .replace(/\bNorth\b/gi, "N")
    .replace(/\bSouth\b/gi, "S")
    .replace(/\bEast\b/gi, "E")
    .replace(/\bWest\b/gi, "W")
    .replace(/\bStreet\b/gi, "St")
    .replace(/\bAvenue\b/gi, "Ave")
    .replace(/\bBoulevard\b/gi, "Blvd")
    .replace(/\bDrive\b/gi, "Dr")
    .replace(/\bLane\b/gi, "Ln")
    .replace(/\bCourt\b/gi, "Ct")
    .replace(/\bPlace\b/gi, "Pl")
    .replace(/\bCircle\b/gi, "Cir")
    .replace(/\bRoad\b/gi, "Rd")
    .replace(/\bParkway\b/gi, "Pkwy")
    .replace(/\bTerrace\b/gi, "Ter")
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalize a street name: shorten only (preserves original casing from Google Places) */
export function normalizeStreet(street: string): string {
  return shortenStreet(street);
}
