import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { ReportBlock, ReportColumn } from "@/domain/final-report";

/**
 * Draws report blocks into an A4 PDF with pdf-lib (pure JavaScript, no browser). The standard
 * Helvetica fonts cover Latin-1 text; any other character is replaced with a close match or "?".
 */

const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = 48;
const CONTENT_WIDTH = PAGE.width - MARGIN * 2;
const INK = rgb(0.094, 0.125, 0.173);
const MUTED = rgb(0.29, 0.325, 0.38);
const LINE = rgb(0.89, 0.9, 0.92);

const SIZE = { title: 20, subtitle: 10.5, heading: 13, text: 10, table: 9 };
const LEADING = 1.35;
const CELL_GAP = 8;

/** Characters outside WinAnsi that the budget's copy uses, with stand-ins Helvetica can draw. */
const FALLBACKS: Record<string, string> = {
  "→": "->",
  "−": "-",
  " ": " ",
  " ": " ",
  " ": " ",
};

export interface PdfOptions {
  title: string;
  language: string;
  /** Footer text for a page, for example "Page 1 of 2". */
  footer: (page: number, pages: number) => string;
}

export async function renderReportPdf(
  blocks: readonly ReportBlock[],
  options: PdfOptions,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(options.title);
  doc.setLanguage(options.language);
  doc.setCreator("Couples Budget");
  doc.setProducer("Couples Budget");
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const encodable = new Map<string, boolean>();
  const clean = (text: string) =>
    Array.from(text, (ch) => {
      const fallback = FALLBACKS[ch];
      if (fallback !== undefined) return fallback;
      if (!encodable.has(ch)) {
        try {
          regular.encodeText(ch);
          bold.encodeText(ch);
          encodable.set(ch, true);
        } catch {
          encodable.set(ch, false);
        }
      }
      return encodable.get(ch) ? ch : "?";
    }).join("");

  let page: PDFPage = doc.addPage([PAGE.width, PAGE.height]);
  let y = PAGE.height - MARGIN;

  const ensure = (height: number) => {
    if (y - height < MARGIN + 16) {
      page = doc.addPage([PAGE.width, PAGE.height]);
      y = PAGE.height - MARGIN;
    }
  };

  const wrap = (text: string, font: PDFFont, size: number, width: number): string[] => {
    const words = clean(text).split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = "";
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width || !current) {
        current = next;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    // A single word wider than the column: cut it so it never runs over the next column.
    return lines.flatMap((line) => {
      if (font.widthOfTextAtSize(line, size) <= width) return [line];
      const parts: string[] = [];
      let part = "";
      for (const ch of line) {
        if (font.widthOfTextAtSize(part + ch, size) > width && part) {
          parts.push(part);
          part = ch;
        } else part += ch;
      }
      if (part) parts.push(part);
      return parts;
    });
  };

  const paragraph = (text: string, font: PDFFont, size: number, color = INK, before = 0) => {
    const lines = wrap(text, font, size, CONTENT_WIDTH);
    const lineHeight = size * LEADING;
    ensure(before + lineHeight * Math.min(lines.length, 2));
    y -= before;
    for (const line of lines) {
      ensure(lineHeight);
      y -= size;
      page.drawText(line, { x: MARGIN, y, size, font, color });
      y -= lineHeight - size;
    }
  };

  const table = (columns: ReportColumn[], rows: { cells: string[]; bold?: boolean }[]) => {
    const size = SIZE.table;
    const lineHeight = size * LEADING;
    const widths = columns.map((c) => c.width * CONTENT_WIDTH);
    const xs = widths.map((_, i) => MARGIN + widths.slice(0, i).reduce((a, b) => a + b, 0));

    const drawRow = (cells: string[], font: PDFFont, color = INK, rule = true) => {
      const wrapped = cells.map((cell, i) =>
        wrap(cell, font, size, widths[i]! - (i < cells.length - 1 ? CELL_GAP : 0)),
      );
      const height = Math.max(1, ...wrapped.map((l) => l.length)) * lineHeight + 4;
      ensure(height);
      wrapped.forEach((lines, i) => {
        const column = columns[i]!;
        const cellWidth = widths[i]! - (i < cells.length - 1 ? CELL_GAP : 0);
        lines.forEach((line, n) => {
          const textWidth = font.widthOfTextAtSize(line, size);
          const x = column.align === "right" ? xs[i]! + cellWidth - textWidth : xs[i]!;
          page.drawText(line, { x, y: y - size - n * lineHeight, size, font, color });
        });
      });
      y -= height;
      if (rule) {
        page.drawLine({
          start: { x: MARGIN, y: y + 2 },
          end: { x: MARGIN + CONTENT_WIDTH, y: y + 2 },
          thickness: 0.5,
          color: LINE,
        });
      }
    };

    y -= 4;
    if (columns.some((c) => c.header))
      drawRow(
        columns.map((c) => c.header),
        bold,
        MUTED,
      );
    for (const row of rows) drawRow(row.cells, row.bold ? bold : regular);
    y -= 6;
  };

  for (const block of blocks) {
    switch (block.kind) {
      case "title":
        paragraph(block.text, bold, SIZE.title, INK);
        y -= 6;
        break;
      case "subtitle":
        paragraph(block.text, regular, SIZE.subtitle, MUTED);
        break;
      case "heading":
        // Keep a heading with at least a few lines of what follows it.
        ensure(SIZE.heading * LEADING + 18 + SIZE.table * LEADING * 3);
        paragraph(block.text, bold, SIZE.heading, INK, 18);
        y -= 2;
        break;
      case "text":
        paragraph(block.text, regular, SIZE.text, INK, 4);
        break;
      case "table":
        table(block.columns, block.rows);
        break;
    }
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const text = clean(options.footer(i + 1, pages.length));
    const width = regular.widthOfTextAtSize(text, 8);
    p.drawText(text, {
      x: PAGE.width - MARGIN - width,
      y: MARGIN / 2,
      size: 8,
      font: regular,
      color: MUTED,
    });
  });

  return doc.save();
}
