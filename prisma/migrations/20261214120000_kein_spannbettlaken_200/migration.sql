-- Kein Spannbettlaken 200 mehr (Mathias 14.12.2026): es gibt nur 180er und 90er (Couch).
-- 1) Betten: jede Breite 200 wird 180 — nichts löschen, Reihenfolge bleibt.
UPDATE "apartments" a
SET "laundryBeds" = (
  SELECT jsonb_agg(
           CASE WHEN e->>'width' = '200' THEN jsonb_set(e, '{width}', '180'::jsonb) ELSE e END
           ORDER BY t.ord)
  FROM jsonb_array_elements(a."laundryBeds") WITH ORDINALITY AS t(e, ord)
)
WHERE jsonb_typeof(a."laundryBeds") = 'array'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(a."laundryBeds") x WHERE x->>'width' = '200');

-- 2) Schlüssel sheets200 nur entfernen, wo der Wert 0 ist. Werte über 0 bleiben unangetastet
--    (die App liest sie nicht mehr) und werden im Deploy-Log gemeldet.
UPDATE "laundry_counts" SET "quantities" = "quantities" - 'sheets200'
WHERE jsonb_typeof("quantities") = 'object' AND "quantities" ? 'sheets200'
  AND jsonb_typeof("quantities"->'sheets200') = 'number' AND ("quantities"->>'sheets200')::numeric = 0;

UPDATE "laundry_deliveries" SET "quantities" = "quantities" - 'sheets200'
WHERE jsonb_typeof("quantities") = 'object' AND "quantities" ? 'sheets200'
  AND jsonb_typeof("quantities"->'sheets200') = 'number' AND ("quantities"->>'sheets200')::numeric = 0;

UPDATE "organizations" SET "laundryReserve" = "laundryReserve" - 'sheets200'
WHERE jsonb_typeof("laundryReserve") = 'object' AND "laundryReserve" ? 'sheets200'
  AND jsonb_typeof("laundryReserve"->'sheets200') = 'number' AND ("laundryReserve"->>'sheets200')::numeric = 0;

UPDATE "cleaning_assignments" SET "laundryQuantity" = "laundryQuantity" - 'sheets200'
WHERE jsonb_typeof("laundryQuantity") = 'object' AND "laundryQuantity" ? 'sheets200'
  AND jsonb_typeof("laundryQuantity"->'sheets200') = 'number' AND ("laundryQuantity"->>'sheets200')::numeric = 0;

-- 3) Verbliebene Werte über 0 melden (nur Anzahl, keine Daten)
DO $$
DECLARE n_counts int; n_deliv int; n_res int; n_assign int;
BEGIN
  SELECT count(*) INTO n_counts FROM "laundry_counts" WHERE jsonb_typeof("quantities") = 'object' AND "quantities" ? 'sheets200';
  SELECT count(*) INTO n_deliv FROM "laundry_deliveries" WHERE jsonb_typeof("quantities") = 'object' AND "quantities" ? 'sheets200';
  SELECT count(*) INTO n_res FROM "organizations" WHERE jsonb_typeof("laundryReserve") = 'object' AND "laundryReserve" ? 'sheets200';
  SELECT count(*) INTO n_assign FROM "cleaning_assignments" WHERE jsonb_typeof("laundryQuantity") = 'object' AND "laundryQuantity" ? 'sheets200';
  RAISE NOTICE 'sheets200 > 0 verblieben: Zaehlungen %, Lieferungen %, Reserve %, Auftraege %', n_counts, n_deliv, n_res, n_assign;
END $$;
