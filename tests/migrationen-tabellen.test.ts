// Schutz vor P3009 auf Render (31.10. und 28.11.2026): Migrationen müssen die echten Tabellennamen (@@map) treffen.
// Die übrigen Tests bauen die Datenbank aus dem Schema, nicht aus den Migrationen — ein falscher Name fiele sonst nicht auf.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = join(__dirname, "..", "prisma", "migrations");
const migrations = readdirSync(dir).filter((d) => /^\d{14}_/.test(d)).sort();
const sql = (d: string) => readFileSync(join(dir, d, "migration.sql"), "utf8");

describe("Migrationen", () => {
  it("ändern nur Tabellen, die vorher angelegt wurden", () => {
    // Die Grundtabellen stammen aus dem Schema (init-Migration ist leer): Tabellenname = @@map, sonst Modellname.
    const schema = readFileSync(join(__dirname, "..", "prisma", "schema.prisma"), "utf8");
    const bekannt = new Set<string>();
    for (const m of Array.from(schema.matchAll(/model (\w+) \{([\s\S]*?)\n\}/g))) bekannt.add(/@@map\("([^"]+)"\)/.exec(m[2]!)?.[1] ?? m[1]!);
    const modelle = new Set(Array.from(schema.matchAll(/model (\w+) \{([\s\S]*?)\n\}/g)).filter((m) => /@@map/.test(m[2]!)).map((m) => m[1]!));
    const fehler: string[] = [];
    for (const d of migrations) {
      const s = sql(d);
      for (const m of Array.from(s.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"([^"]+)"/g))) bekannt.add(m[1]!);
      for (const m of Array.from(s.matchAll(/ALTER TABLE (?:ONLY )?(?:IF EXISTS )?"([^"]+)"/g))) if (!bekannt.has(m[1]!) || modelle.has(m[1]!)) fehler.push(`${d}: ${m[1]}`);
      for (const m of Array.from(s.matchAll(/ALTER TABLE (?:ONLY )?(?:IF EXISTS )?"([^"]+)" RENAME TO "([^"]+)"/g))) bekannt.add(m[2]!);
    }
    expect(fehler).toEqual([]);
  });
});
