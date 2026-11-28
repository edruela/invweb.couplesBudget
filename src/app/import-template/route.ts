import { readFile } from "node:fs/promises";
import path from "node:path";

/** The import template: the sample file from fixtures/, as a download. */
export async function GET() {
  const csv = await readFile(path.join(process.cwd(), "fixtures/budget-import-template.csv"));
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="budget-import-template.csv"',
    },
  });
}
