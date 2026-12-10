import { expect, it } from "vitest";
import { evidenceFragments, resolveNodeAnalysis, type ReferencedNode } from "./evidence";

const source = "場地維修，活動改到星期天。";
const output = "活動移到週日！　原報名有效。";
const facts = [{ id: "f1", text: "活動改到星期天。" }, { id: "f2", text: "場地維修。" }];
const node: ReferencedNode = {
  facts: {
    f1: { status: "retained", outputRef: "p1", reason: "週日與星期天同義。" },
    f2: { status: "omitted", outputRef: "", reason: "未提維修。" },
  },
  distortions: [
    { type: "omission", factId: "f2", sourceRef: "s1", outputRef: "", reason: "省略原因。" },
    { type: "addition", factId: null, sourceRef: "", outputRef: "p2", reason: "來源未提供報名資訊。" },
  ],
};

it("uses exact source and output fragments with their original Chinese punctuation", () => {
  const analysis = resolveNodeAnalysis("agent-1", node, facts, source, output);
  expect(analysis.retentionRate).toBe(0.5);
  expect(analysis.facts.map(({ evidence }) => evidence)).toEqual(["活動移到週日！", ""]);
  expect(analysis.distortions.map(({ sourceEvidence, outputEvidence }) => [sourceEvidence, outputEvidence]))
    .toEqual([["場地維修，", ""], ["", "原報名有效。"]]);
  expect(evidenceFragments(source, "s").map(({ text }) => text)).toEqual(["場地維修，", "活動改到星期天。"]);
});

it("rejects cross-node references and evidence on the absent side of omissions", () => {
  const invalid = structuredClone(node);
  invalid.facts.f1.outputRef = "agent-2:p1";
  expect(() => resolveNodeAnalysis("agent-1", invalid, facts, source, output)).toThrow(/Fact outputRef/);
  invalid.facts.f1.outputRef = "p1";
  invalid.distortions[0].outputRef = "p1";
  expect(() => resolveNodeAnalysis("agent-1", invalid, facts, source, output)).toThrow(/must be empty/);
});

it("allows overlapping exaggeration and alteration only with evidence from both texts", () => {
  const original = "活動可能延後。";
  const retold = "活動一定延後。";
  const altered: ReferencedNode = {
    facts: { f1: { status: "altered", outputRef: "p1", reason: "可能改成一定。" } },
    distortions: (["exaggeration", "alteration"] as const).map((type) => ({
      type, factId: "f1", sourceRef: "s1", outputRef: "p1", reason: "提高確定性。",
    })),
  };
  const units = [{ id: "f1", text: original }];
  const analysis = resolveNodeAnalysis("agent-1", altered, units, original, retold);
  expect(analysis.retentionRate).toBe(0);
  expect(analysis.distortions.map((item) => item.type)).toEqual(["exaggeration", "alteration"]);
  expect(analysis.distortions.every((item) => item.sourceEvidence === original && item.outputEvidence === retold)).toBe(true);
  altered.distortions[0].sourceRef = "";
  expect(() => resolveNodeAnalysis("agent-1", altered, units, original, retold)).toThrow(/sourceRef/);
});

it("rejects incompatible labels, missing per-fact labels, and an invalid synthesized link", () => {
  const incompatible = structuredClone(node);
  incompatible.distortions[0].factId = "f1";
  expect(() => resolveNodeAnalysis("agent-1", incompatible, facts, source, output)).toThrow(/matching judgment/);
  incompatible.distortions[0].factId = "missing";
  expect(() => resolveNodeAnalysis("agent-1", incompatible, facts, source, output)).toThrow(/unknown fact/);
  incompatible.distortions.shift();
  expect(() => resolveNodeAnalysis("agent-1", incompatible, facts, source, output)).toThrow(/own matching distortion/);
  incompatible.distortions[0].factId = "f1";
  expect(() => resolveNodeAnalysis("agent-1", incompatible, facts, source, output)).toThrow(/cannot link/);
});

it("rejects an altered fact with only an exaggeration or an unrelated output excerpt", () => {
  const changedSource = "活動可能延後。";
  const changedOutput = "活動一定延後！原報名有效。";
  const units = [{ id: "schedule", text: changedSource }];
  const response: ReferencedNode = {
    facts: { f1: { status: "altered", outputRef: "p1", reason: "可能改成一定" } },
    distortions: [{ type: "exaggeration", factId: "f1", sourceRef: "s1", outputRef: "p1", reason: "提高確定性" }],
  };
  expect(() => resolveNodeAnalysis("agent-1", response, units, changedSource, changedOutput)).toThrow(/own matching distortion/);
  response.distortions.push({ ...response.distortions[0], type: "alteration", outputRef: "p2" });
  expect(() => resolveNodeAnalysis("agent-1", response, units, changedSource, changedOutput)).toThrow(/linked distortion evidence/);
  response.distortions[1].outputRef = "p1";
  expect(resolveNodeAnalysis("agent-1", response, units, changedSource, changedOutput).distortions
    .map(({ factId }) => factId)).toEqual(["schedule", "schedule"]);
});
