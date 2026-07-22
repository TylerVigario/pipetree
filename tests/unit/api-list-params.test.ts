import { describe, expect, it } from "vitest";
import { parsePagination, parseSort, parseFields, paginated } from "@/lib/api/list-params";

const sp = (qs: string) => new URLSearchParams(qs);

describe("parsePagination", () => {
  it("defaults to limit 25 / offset 0 when absent", () => {
    expect(parsePagination(sp(""))).toEqual({ limit: 25, offset: 0 });
  });

  it("parses valid limit + offset", () => {
    expect(parsePagination(sp("limit=10&offset=20"))).toEqual({ limit: 10, offset: 20 });
  });

  it("clamps limit to the max (100) and floors junk to the default", () => {
    expect(parsePagination(sp("limit=500")).limit).toBe(100);
    expect(parsePagination(sp("limit=abc")).limit).toBe(25);
    expect(parsePagination(sp("limit=0")).limit).toBe(25);
    expect(parsePagination(sp("limit=-5")).limit).toBe(25);
  });

  it("floors a negative / junk offset to 0", () => {
    expect(parsePagination(sp("offset=-3")).offset).toBe(0);
    expect(parsePagination(sp("offset=nope")).offset).toBe(0);
  });

  it("honors custom default + max", () => {
    expect(parsePagination(sp(""), { defaultLimit: 50, maxLimit: 200 }).limit).toBe(50);
    expect(parsePagination(sp("limit=150"), { maxLimit: 200 }).limit).toBe(150);
  });
});

describe("parseSort", () => {
  const allowed = ["date", "name"] as const;
  const fallback = { field: "date", direction: "desc" } as const;

  it("falls back when sort is absent", () => {
    expect(parseSort(sp(""), allowed, fallback)).toEqual(fallback);
  });

  it("reads a leading '-' as descending", () => {
    expect(parseSort(sp("sort=-date"), allowed, fallback)).toEqual({
      field: "date",
      direction: "desc",
    });
  });

  it("reads the order param when no '-' prefix, defaulting to desc", () => {
    expect(parseSort(sp("sort=name&order=asc"), allowed, fallback)).toEqual({
      field: "name",
      direction: "asc",
    });
    expect(parseSort(sp("sort=name"), allowed, fallback)).toEqual({
      field: "name",
      direction: "desc",
    });
  });

  it("'-' prefix wins over a conflicting order param", () => {
    expect(parseSort(sp("sort=-name&order=asc"), allowed, fallback).direction).toBe("desc");
  });

  it("falls back on an unknown sort field (no Prisma orderBy 500)", () => {
    expect(parseSort(sp("sort=ssn"), allowed, fallback)).toEqual(fallback);
  });
});

describe("parseFields", () => {
  const allowed = ["name", "clientId", "active"] as const;

  it("returns undefined when fields is absent (full default set)", () => {
    expect(parseFields(sp(""), allowed)).toBeUndefined();
  });

  it("always includes id and intersects with allowed", () => {
    expect(parseFields(sp("fields=name,clientId"), allowed)).toEqual({
      id: true,
      name: true,
      clientId: true,
    });
  });

  it("silently ignores unknown field names", () => {
    expect(parseFields(sp("fields=name,ssn,password"), allowed)).toEqual({
      id: true,
      name: true,
    });
  });

  it("yields just id for an all-unknown / empty selection", () => {
    expect(parseFields(sp("fields=ssn"), allowed)).toEqual({ id: true });
    expect(parseFields(sp("fields="), allowed)).toEqual({ id: true });
  });
});

describe("paginated", () => {
  it("wraps data in the canonical envelope", () => {
    expect(paginated([1, 2, 3], { total: 42, limit: 25, offset: 0 })).toEqual({
      data: [1, 2, 3],
      pagination: { total: 42, limit: 25, offset: 0 },
    });
  });
});
