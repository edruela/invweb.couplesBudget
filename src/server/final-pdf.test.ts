import { describe, expect, it } from "vitest";
import type { ReviewEventInput } from "@/domain/decisions";
import { buildFinalBudget } from "@/domain/final";
import { buildFinalReport, type ReportBlock } from "@/domain/final-report";
import { NAMES, caseInput, translator, usd } from "@/test/final-helpers";
import { pdfText } from "@/test/pdf-text";
import { CASE_COMMITMENTS } from "@/test/review-case";
import { renderReportPdf } from "./final-pdf";

const events: ReviewEventInput[] = [
  {
    id: "e1",
    action: "edit_amount",
    before: { category: "Leisure", subcategory: "Dining out", bucket: "regular", amount: 15000 },
    after: { category: "Leisure", subcategory: "Dining out", bucket: "regular", amount: 12000 },
    createdAt: new Date(Date.UTC(2026, 10, 28, 9)),
    actor: "B",
  },
];

function report(rolloverEnabled = true) {
  const budget = buildFinalBudget({
    commitments: CASE_COMMITMENTS,
    expenses: caseInput(),
    rolloverEnabled,
  });
  const blocks = buildFinalReport({
    year: 2027,
    familyName: "Rivera family",
    names: NAMES,
    budget,
    events,
    t: translator("final"),
    money: usd,
    dateTime: () => "Nov 28, 2026",
  });
  return { budget, blocks };
}

const textOf = (blocks: ReportBlock[]) =>
  blocks.flatMap((b) =>
    b.kind === "table"
      ? [...b.columns.map((c) => c.header), ...b.rows.flatMap((r) => r.cells)]
      : [b.text],
  );

const render = (blocks: ReportBlock[]) =>
  renderReportPdf(blocks, {
    title: "2027 family budget",
    language: "en",
    footer: (page, pages) => `Page ${page} of ${pages}`,
  });

describe("buildFinalReport", () => {
  it("has the totals, the monthly view, the lists and the decisions", () => {
    const { blocks } = report();
    const text = textOf(blocks);
    expect(text[0]).toBe("2027 family budget");
    expect(text).toContain("Approved by Daniel and Maria");
    // Regular per month: available, covered and balance for Daniel, Maria and the family.
    for (const value of ["$3,000/mo", "$2,280/mo", "+$720/mo left", "−$69.99/mo short"]) {
      expect(text).toContain(value);
    }
    expect(text).toContain("$3,149.99/mo");
    // Special per year, with the roll-over as its own line.
    for (const value of ["$8,640/yr", "$13,640/yr", "$17,640/yr", "$14,501.01/yr"]) {
      expect(text).toContain(value);
    }
    expect(text).toContain("Roll-over");
    expect(text).toContain("Pays $2,280/mo every month");
    expect(text).toContain("Pays $869.99/mo every month");
    expect(text).toContain("70% of $99.99/mo");
    expect(text).toContain("Daniel 50%: $500.51/yr · Maria 50%: $500.50/yr");
    expect(text).toContain("Removed from 2027");
    expect(text).toContain("Reason: We read it online");
    expect(text).toContain("Edited: Leisure › Dining out");
    expect(text).toContain("$150/mo → $120/mo");
    expect(text).toContain("Maria, Nov 28, 2026");
  });

  it("leaves the roll-over line out when it is off, and says so", () => {
    const text = textOf(report(false).blocks);
    expect(text).not.toContain("Roll-over");
    expect(text).toContain(
      "Roll-over is off for 2027: unused regular budget isn't added to special projects.",
    );
  });
});

describe("renderReportPdf", () => {
  it("makes a PDF with the same totals as the report", async () => {
    const { blocks } = report();
    const bytes = await render(blocks);
    expect(Buffer.from(bytes.slice(0, 5)).toString("latin1")).toBe("%PDF-");
    const drawn = pdfText(bytes).join("\n");
    // Characters Helvetica can't draw get a stand-in ("−" → "-", "→" → "->").
    for (const value of [
      "2027 family budget",
      "$2,280/mo",
      "-$69.99/mo short",
      "$13,640/yr",
      "$14,501.01/yr",
      "Pays $869.99/mo every month",
      "$150/mo -> $120/mo",
      "Page 1 of",
    ]) {
      expect(drawn).toContain(value);
    }
  });

  it("breaks long reports over several pages and replaces characters it can't draw", async () => {
    const long: ReportBlock[] = [
      { kind: "title", text: "Budget 日本" },
      {
        kind: "table",
        columns: [
          { header: "Expense", width: 0.7, align: "left" },
          { header: "Amount", width: 0.3, align: "right" },
        ],
        rows: Array.from({ length: 150 }, (_, i) => ({
          cells: [`Expense ${i} with a long name that has to wrap inside its column`, "$1/mo"],
        })),
      },
    ];
    const bytes = await render(long);
    const drawn = pdfText(bytes);
    expect(drawn).toContain("Budget ??");
    expect(drawn.some((s) => /^Page 1 of [2-9]$/.test(s))).toBe(true);
    expect(drawn.join("\n")).toContain("Expense 149");
  });
});
