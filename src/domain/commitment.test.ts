import { describe, expect, it } from "vitest";
import { canEditCommitment, commitmentTotals, parseCommitment } from "./commitment";

const usd = { currency: "USD" };

describe("commitmentTotals", () => {
  it("adds twelve months of regular to the special amount (demo: Daniel)", () => {
    expect(commitmentTotals({ regularMonthly: 450000, specialAnnual: 800000 })).toEqual({
      regularAnnual: 5400000,
      totalAnnual: 6200000,
    });
  });
});

describe("canEditCommitment", () => {
  it("allows changes while it's a draft, in setup and planning", () => {
    expect(canEditCommitment({ yearStatus: "setup", status: null })).toEqual({ ok: true });
    expect(canEditCommitment({ yearStatus: "planning", status: "draft" })).toEqual({ ok: true });
  });

  it("locks once submitted", () => {
    expect(canEditCommitment({ yearStatus: "planning", status: "submitted" })).toEqual({
      ok: false,
      error: "commitment_submitted",
    });
  });

  it("is closed once the joint review starts", () => {
    for (const yearStatus of ["review", "approved"] as const) {
      expect(canEditCommitment({ yearStatus, status: "draft" })).toEqual({
        ok: false,
        error: "commitment_closed",
      });
    }
  });
});

describe("parseCommitment", () => {
  it("parses typed amounts into cents", () => {
    expect(
      parseCommitment(
        { regularMonthly: "$4,500", specialAnnual: "8000.50" },
        { ...usd, submit: true },
      ),
    ).toEqual({ ok: true, amounts: { regularMonthly: 450000, specialAnnual: 800050 } });
  });

  it("lets a draft leave amounts empty", () => {
    expect(
      parseCommitment({ regularMonthly: "", specialAnnual: " " }, { ...usd, submit: false }),
    ).toEqual({ ok: true, amounts: { regularMonthly: 0, specialAnnual: 0 } });
  });

  it("needs both amounts to submit, and at least one above zero", () => {
    expect(
      parseCommitment({ regularMonthly: "", specialAnnual: "100" }, { ...usd, submit: true }),
    ).toEqual({ ok: false, fields: { regularMonthly: "required" } });
    expect(
      parseCommitment({ regularMonthly: "0", specialAnnual: "0" }, { ...usd, submit: true }),
    ).toEqual({ ok: false, fields: {}, bothZero: true });
    expect(
      parseCommitment({ regularMonthly: "0", specialAnnual: "9000" }, { ...usd, submit: true }),
    ).toEqual({ ok: true, amounts: { regularMonthly: 0, specialAnnual: 900000 } });
  });

  it("reports each bad field", () => {
    expect(
      parseCommitment({ regularMonthly: "abc", specialAnnual: "-5" }, { ...usd, submit: false }),
    ).toEqual({ ok: false, fields: { regularMonthly: "not_a_number", specialAnnual: "negative" } });
    expect(
      parseCommitment(
        { regularMonthly: "20,000,000", specialAnnual: "1" },
        { ...usd, submit: false },
      ),
    ).toEqual({ ok: false, fields: { regularMonthly: "too_large" } });
  });
});
