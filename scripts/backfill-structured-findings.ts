/**
 * Backfills `cases.settings.structured_findings` from the legacy free-text
 * `cases.diagnostic_findings` column.
 *
 * Safety rules:
 *  - Read-only by default. Pass `--apply` to write.
 *  - Never touches `diagnostic_findings` (the readable text stays as-is).
 *  - Never overwrites a case that already has chunks, unless `--force` is passed.
 *  - Skips text that does not split into at least two test headings, so plain
 *    free text keeps using the legacy parser.
 *
 * Usage:
 *   npx tsx scripts/backfill-structured-findings.ts            # dry run
 *   npx tsx scripts/backfill-structured-findings.ts --apply    # write
 *   npx tsx scripts/backfill-structured-findings.ts --apply --case=<id>
 *   npx tsx scripts/backfill-structured-findings.ts --apply --force --case=<id>  # re-split
 */

import { createClient } from "@supabase/supabase-js";
import { loadEnvConfig } from "@next/env";
import {
  parseDiagnosticFindingsText,
  readStructuredFindings,
  withStructuredFindings,
} from "../features/cases/models/structuredFindings";

loadEnvConfig(process.cwd());

const APPLY = process.argv.includes("--apply");
const FORCE = process.argv.includes("--force");
const caseFilter =
  process.argv.find((arg) => arg.startsWith("--case="))?.slice("--case=".length)?.trim() ?? "";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceKey) {
  console.error(
    "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. Set them in .env.local first.",
  );
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

type CaseRow = {
  id: string;
  title: string | null;
  diagnostic_findings: string | null;
  settings: Record<string, unknown> | null;
};

async function run() {
  console.log(
    `[backfill] mode=${APPLY ? "APPLY" : "DRY RUN"}${FORCE ? " force" : ""}${caseFilter ? ` case=${caseFilter}` : ""}`,
  );

  let from = 0;
  const pageSize = 100;
  let scanned = 0;
  let alreadyStructured = 0;
  let noText = 0;
  let notSplittable = 0;
  let planned = 0;
  let written = 0;
  const failures: string[] = [];

  for (;;) {
    let query = supabase
      .from("cases")
      .select("id, title, diagnostic_findings, settings")
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (caseFilter) query = query.eq("id", caseFilter);

    const { data, error } = await query;
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as CaseRow[];
    if (rows.length === 0) break;

    for (const row of rows) {
      scanned += 1;
      if (!FORCE && readStructuredFindings(row.settings).length > 0) {
        alreadyStructured += 1;
        continue;
      }
      const text = typeof row.diagnostic_findings === "string" ? row.diagnostic_findings : "";
      if (!text.trim()) {
        noText += 1;
        continue;
      }
      const blocks = parseDiagnosticFindingsText(text);
      if (blocks.length < 2) {
        notSplittable += 1;
        continue;
      }

      planned += 1;
      console.log(
        `[backfill] ${APPLY ? "write" : "would write"} ${row.id} (${row.title ?? "untitled"}) -> ${blocks.length} chunks: ${blocks
          .map((block) => block.title)
          .join(" | ")}`,
      );

      if (!APPLY) continue;
      const nextSettings = withStructuredFindings(row.settings, blocks);
      const { error: updateError } = await supabase
        .from("cases")
        .update({ settings: nextSettings })
        .eq("id", row.id);
      if (updateError) {
        failures.push(`${row.id}: ${updateError.message}`);
        console.error(`[backfill] FAILED ${row.id}: ${updateError.message}`);
      } else {
        written += 1;
      }
    }

    if (rows.length < pageSize) break;
    from += pageSize;
  }

  console.log("[backfill] summary", {
    scanned,
    alreadyStructured,
    noText,
    notSplittable,
    planned,
    written,
    failures: failures.length,
  });
  if (!APPLY && planned > 0) {
    console.log("[backfill] dry run only. Re-run with --apply to write these changes.");
  }
  if (failures.length > 0) process.exitCode = 1;
}

run().catch((err) => {
  console.error("[backfill] failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
