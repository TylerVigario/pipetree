import { z } from "zod";

/**
 * Response contracts for the Google Places proxy routes. These aren't Prisma
 * echoes — each route transforms Google's payload into a curated wire shape,
 * and the schema is that shape's source of truth.
 */

/** GET `/api/places/autocomplete` — curated prediction list. */
export const placeAutocompleteResponseSchema = z.object({
  predictions: z.array(
    z.object({
      place_id: z.string(),
      description: z.string(),
      structured_formatting: z.object({
        main_text: z.string(),
        secondary_text: z.string(),
      }),
    }),
  ),
});

/** GET `/api/places/details` — the resolved coordinates. */
export const placeDetailsResponseSchema = z.object({
  lat: z.number(),
  lng: z.number(),
});

/** GET `/api/places/reverse-geocode` — city/state (null when unresolved). */
export const reverseGeocodeResponseSchema = z.object({
  city: z.string().nullable(),
  state: z.string().nullable(),
});
