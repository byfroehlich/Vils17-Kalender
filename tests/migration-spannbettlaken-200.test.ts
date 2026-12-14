// Migration 20261214120000_kein_spannbettlaken_200 (Mathias 14.12.2026):
// Breite 200 → 180, sheets200 nur bei Wert 0 entfernen, Werte > 0 bleiben.
import { describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SQL = readFileSync(join(__dirname, "../prisma/migrations/20261214120000_kein_spannbettlaken_200/migration.sql"), "utf8");

describe("Migration kein Spannbettlaken 200", () => {
  it("setzt Breite 200 auf 180 und entfernt nur sheets200 = 0", async () => {
    const db = new PGlite();
    await db.exec(`
      CREATE TABLE apartments (id text, "laundryBeds" jsonb);
      CREATE TABLE laundry_counts (id text, quantities jsonb);
      CREATE TABLE laundry_deliveries (id text, quantities jsonb);
      CREATE TABLE organizations (id text, "laundryReserve" jsonb);
      CREATE TABLE cleaning_assignments (id text, "laundryQuantity" jsonb);
      INSERT INTO apartments VALUES
        ('l', '[{"width":200,"persons":2},{"width":200,"persons":2}]'),
        ('p', '[{"width":200,"persons":2},{"width":180,"persons":2},{"width":90,"persons":1}]'),
        ('x', NULL),
        ('y', '[{"width":180,"persons":2}]');
      INSERT INTO laundry_counts VALUES ('c0', '{"beds":9,"sheets200":0}'), ('c1', '{"beds":9,"sheets200":3}'), ('c2', '{"beds":1}');
      INSERT INTO laundry_deliveries VALUES ('d0', '{"sheets200":0,"beds":2}');
      INSERT INTO organizations VALUES ('o', '{"beds":2,"sheets200":1}'), ('o2', NULL);
      INSERT INTO cleaning_assignments VALUES ('a', '{"beds":1,"sheets200":0}'), ('b', NULL);
    `);
    await db.exec(SQL);
    const rows = async (t: string) => (await db.query<Record<string, unknown>>(`SELECT * FROM ${t} ORDER BY id`)).rows;

    const apts = await rows("apartments");
    expect(apts.map((a) => a.laundryBeds)).toEqual([
      [{ width: 180, persons: 2 }, { width: 180, persons: 2 }],
      [{ width: 180, persons: 2 }, { width: 180, persons: 2 }, { width: 90, persons: 1 }],
      null,
      [{ width: 180, persons: 2 }],
    ]);
    expect((await rows("laundry_counts")).map((r) => r.quantities)).toEqual([{ beds: 9 }, { beds: 9, sheets200: 3 }, { beds: 1 }]);
    expect((await rows("laundry_deliveries")).map((r) => r.quantities)).toEqual([{ beds: 2 }]);
    expect((await rows("organizations")).map((r) => r.laundryReserve)).toEqual([{ beds: 2, sheets200: 1 }, null]);
    expect((await rows("cleaning_assignments")).map((r) => r.laundryQuantity)).toEqual([{ beds: 1 }, null]);
    await db.close();
  });
});
