/**
 * One-shot resolver: takes the hand-curated list of real addresses on
 * the seed project's Riverdale block, queries Google Geocoding for
 * each, writes `riverdale-addresses.json` with placeId + lat/lng.
 *
 * Run with:
 *   npx tsx prisma/seed-data/resolve-addresses.ts
 */

import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

if (!process.env.GOOGLE_MAPS_API_KEY) {
  const envPath = path.join(__dirname, "..", "..", ".env");
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, "utf-8");
    for (const line of content.split("\n")) {
      const m = line.match(/^GOOGLE_MAPS_API_KEY\s*=\s*(.*)$/);
      if (m) {
        process.env.GOOGLE_MAPS_API_KEY = m[1].trim();
        break;
      }
    }
  }
}

const API_KEY = process.env.GOOGLE_MAPS_API_KEY;
if (!API_KEY) {
  console.error("GOOGLE_MAPS_API_KEY missing");
  process.exit(1);
}

// Hand-curated by the project owner — these are the actual real
// addresses on the block bounded by W Tiger Ave, W Luna Dr,
// S Haslam Ave, and S Feland Ave in Riverdale, CA.
//
// Each row: [houseNumber, streetQuery, optionalBuildingTag]
const ADDRESSES: [string, string, string?][] = [
  // W Tiger Ave (12 houses)
  ["3253", "W Tiger Ave"],
  ["3266", "W Tiger Ave"],
  ["3280", "W Tiger Ave"],
  ["3281", "W Tiger Ave"],
  ["3292", "W Tiger Ave"],
  ["3293", "W Tiger Ave"],
  ["3304", "W Tiger Ave"],
  ["3305", "W Tiger Ave"],
  ["3318", "W Tiger Ave"],
  ["3319", "W Tiger Ave"],
  ["3334", "W Tiger Ave"],
  ["3335", "W Tiger Ave"],
  // W Luna Dr (11 houses)
  ["3262", "W Luna Dr"],
  ["3265", "W Luna Dr"],
  ["3279", "W Luna Dr"],
  ["3286", "W Luna Dr"],
  ["3291", "W Luna Dr"],
  ["3296", "W Luna Dr"],
  ["3303", "W Luna Dr"],
  ["3306", "W Luna Dr"],
  ["3316", "W Luna Dr"],
  ["3317", "W Luna Dr"],
  ["3328", "W Luna Dr"],
  // S Haslam Ave (6 — between Tiger and Luna)
  ["21305", "S Haslam Ave"],
  ["21320", "S Haslam Ave"],
  ["21321", "S Haslam Ave"],
  ["21333", "S Haslam Ave"],
  ["21347", "S Haslam Ave"],
  ["21361", "S Haslam Ave"],
  // S Feland Ave (5 — between Tiger and Luna; one is a school)
  ["21285", "S Feland Ave"],
  ["21295", "S Feland Ave"],
  ["21304", "S Feland Ave", "School"],
  ["21325", "S Feland Ave"],
  ["21341", "S Feland Ave"],
];

interface ResolvedAddress {
  houseNumber: string;
  streetName: string; // short form (e.g. "W Tiger Ave")
  building: string | null;
  formatted: string;
  placeId: string;
  latitude: number;
  longitude: number;
}

interface GeocodeResult {
  results: {
    formatted_address: string;
    place_id: string;
    geometry: {
      location: { lat: number; lng: number };
      location_type: string;
    };
    address_components: { long_name: string; short_name: string; types: string[] }[];
  }[];
  status: string;
}

async function geocode(address: string): Promise<GeocodeResult> {
  const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&key=${API_KEY}`;
  const res = await fetch(url);
  return (await res.json()) as GeocodeResult;
}

function getShortStreet(r: GeocodeResult["results"][number]): string {
  const route = r.address_components.find((c) => c.types.includes("route"));
  return route?.short_name ?? "";
}

async function main() {
  console.log(`Resolving ${ADDRESSES.length} hand-curated addresses...\n`);
  const resolved: ResolvedAddress[] = [];
  const failed: string[] = [];

  for (const [houseNumber, streetQuery, building] of ADDRESSES) {
    const query = `${houseNumber} ${streetQuery}, Riverdale, CA`;
    try {
      const data = await geocode(query);
      if (data.status !== "OK" || !data.results.length) {
        console.log(`  ✗ ${query} (${data.status})`);
        failed.push(query);
        continue;
      }
      const r = data.results[0];
      resolved.push({
        houseNumber,
        streetName: getShortStreet(r) || streetQuery,
        building: building ?? null,
        formatted: r.formatted_address,
        placeId: r.place_id,
        latitude: r.geometry.location.lat,
        longitude: r.geometry.location.lng,
      });
      console.log(
        `  ✓ ${houseNumber} ${getShortStreet(r)}${building ? ` (${building})` : ""} — ${r.geometry.location_type}`,
      );
    } catch (e) {
      console.log(`  ! ${query}: ${(e as Error).message}`);
      failed.push(query);
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }

  const out = path.join(__dirname, "riverdale-addresses.json");
  fs.writeFileSync(out, JSON.stringify(resolved, null, 2));
  console.log(`\n${resolved.length} resolved, ${failed.length} failed.`);
  console.log(`Wrote ${out}`);
  if (failed.length) {
    console.log("Failed:", failed);
  }
}

void main();
