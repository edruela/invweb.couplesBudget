import { describe, expect, it } from "vitest";
import { buildSteps, partnerStage, type PartnerFacts } from "./progress";

const fresh: PartnerFacts = { commitment: "none", boardSubmitted: false, approved: false };
const committed: PartnerFacts = { ...fresh, commitment: "submitted" };
const boarded: PartnerFacts = { ...committed, boardSubmitted: true };

describe("buildSteps", () => {
  it("starts with step 1 current and step 2 waiting for the import", () => {
    expect(
      buildSteps({ status: "setup", expenseCount: 0, partners: [fresh, null] }).map((s) => [
        s.state,
        s.note,
      ]),
    ).toEqual([
      ["current", "notStarted"],
      ["upcoming", "waitingForImport"],
      ["upcoming", "opensWhenBothSubmit"],
      ["upcoming", "notStarted"],
    ]);
  });

  it("counts partners who submitted", () => {
    const steps = buildSteps({
      status: "planning",
      expenseCount: 25,
      partners: [committed, fresh],
    });
    expect(steps[0]).toEqual({ number: 1, state: "current", note: "someSubmitted", count: 1 });
    expect(steps[1]).toEqual({ number: 2, state: "current", note: "inProgress" });
  });

  it("matches the dashboard mock: both committed, one board submitted", () => {
    const steps = buildSteps({
      status: "planning",
      expenseCount: 25,
      partners: [committed, boarded],
    });
    expect(steps.map((s) => s.note)).toEqual([
      "bothSubmitted",
      "someSubmitted",
      "opensWhenBothSubmit",
      "notStarted",
    ]);
  });

  it("marks review and approval", () => {
    expect(
      buildSteps({ status: "review", expenseCount: 25, partners: [boarded, boarded] }).map(
        (s) => s.state,
      ),
    ).toEqual(["done", "done", "current", "upcoming"]);
    expect(
      buildSteps({ status: "approved", expenseCount: 25, partners: [boarded, boarded] }).map(
        (s) => s.state,
      ),
    ).toEqual(["done", "done", "done", "done"]);
  });
});

describe("partnerStage", () => {
  it("follows the partner through the year", () => {
    expect(partnerStage("setup", null)).toBe("notJoined");
    expect(partnerStage("setup", fresh)).toBe("notStarted");
    expect(partnerStage("setup", { ...fresh, commitment: "draft" })).toBe("committing");
    expect(partnerStage("setup", committed)).toBe("commitmentSubmitted");
    expect(partnerStage("planning", committed)).toBe("planning");
    expect(partnerStage("planning", boarded)).toBe("boardSubmitted");
    expect(partnerStage("review", boarded)).toBe("inReview");
    expect(partnerStage("review", { ...boarded, approved: true })).toBe("approvedReview");
    expect(partnerStage("approved", boarded)).toBe("approved");
  });
});
