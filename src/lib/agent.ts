// Tool-connected investigation: Gemini calls Kaval's read-only tools through native
// function calling, one step at a time, to separate the hypotheses that survived the
// first round. Each call runs against the telemetry source and its result becomes
// ledger evidence. The loop stops when Gemini answers in text or the budget runs out.

import type { Content, FunctionDeclaration, Part } from "@google/genai";
import type { Hypothesis, Telemetry, TestTool, TestResult } from "./types";
import type { Analysis } from "./analysis";
import type { Ledger } from "./ledger";
import { runTest, TOOL_DOCS, K8S_REASONS, PATTERN_HINT, cleanArgs } from "./tools";
import { generate, type CallOptions } from "./gemini";
import type { PromptGuard } from "./prompt-guard";

export const STEP_BUDGET = Math.max(1, Math.min(10, Number(process.env.KAVAL_STEP_BUDGET ?? 6) || 6));

export interface AgentStep {
  tool: string;
  args: Record<string, string>;
  finding: string;
  evidence_ids: string[];
}

function declarations(services: string[]): FunctionDeclaration[] {
  const svc = { type: "string", enum: services, description: "Service to test" };
  const hyp = { type: "string", description: "Hypothesis this test is for, e.g. H2" };
  const mk = (name: TestTool, extra: Record<string, unknown>, required: string[]): FunctionDeclaration => ({
    name,
    description: TOOL_DOCS[name],
    parametersJsonSchema: { type: "object", properties: { hypothesis_id: hyp, service: svc, ...extra }, required: ["hypothesis_id", "service", ...required] },
  });
  return [
    mk("onset_order", {}, []),
    mk("metric_anomalous", { metric: { type: "string", enum: ["error_rate", "p95_ms", "restarts", "cpu", "mem_mb", "available"] } }, ["metric"]),
    mk("logs_match", { pattern: { type: "string", description: PATTERN_HINT } }, ["pattern"]),
    mk("recent_change", {}, []),
    mk("k8s_event", { reason: { type: "string", enum: K8S_REASONS, description: "Kubernetes event reason" } }, ["reason"]),
    mk("get_trace", {}, []),
  ];
}

/**
 * Let Gemini run up to STEP_BUDGET more read-only tests. Results are attached to the
 * hypothesis Gemini names, so a failing test can still strike a suspect out.
 */
export async function runAgent(
  t: Telemetry,
  a: Analysis,
  ledger: Ledger,
  hypotheses: Hypothesis[],
  boardText: string,
  system: string,
  guard: PromptGuard,
  o: CallOptions,
): Promise<AgentStep[]> {
  const steps: AgentStep[] = [];
  const contents: Content[] = [
    {
      role: "user",
      parts: [
        {
          text: `${boardText}

TASK: Several hypotheses may still be standing. Use the tools to run up to ${STEP_BUDGET} more read-only tests that would separate them,
preferring tests that could prove the current favourite WRONG. Pass the hypothesis_id each test is for.
When you have nothing useful left to test, reply with one short sentence and no tool call.`,
        },
      ],
    },
  ];
  const tools = [{ functionDeclarations: declarations(t.services) }];

  for (let round = 0; round < STEP_BUDGET && steps.length < STEP_BUDGET; round++) {
    const res = await generate(contents, { systemInstruction: system, tools }, o);
    const calls = res.functionCalls ?? [];
    if (!calls.length) break;
    const modelParts: Part[] = res.candidates?.[0]?.content?.parts ?? calls.map((c) => ({ functionCall: c }));
    contents.push({ role: "model", parts: modelParts });

    const responses: Part[] = [];
    for (const call of calls) {
      if (steps.length >= STEP_BUDGET) {
        responses.push({ functionResponse: { id: call.id, name: call.name, response: { error: "Step budget reached." } } });
        continue;
      }
      const tool = call.name as TestTool;
      if (!(tool in TOOL_DOCS)) {
        responses.push({ functionResponse: { id: call.id, name: call.name, response: { error: `Unknown tool ${call.name}.` } } });
        continue;
      }
      const hypothesis_id = String(call.args?.hypothesis_id ?? "");
      const testArgs = cleanArgs(tool, call.args ?? {});
      const result: TestResult = runTest({ tool, args: testArgs, claim: `Agent test for ${hypothesis_id ?? "the board"}` }, t, a, ledger);
      steps.push({ tool, args: testArgs, finding: result.finding, evidence_ids: result.evidence_ids });
      const h = hypotheses.find((x) => x.id === hypothesis_id);
      if (h && !h.tests.some((x) => x.tool === tool && JSON.stringify(x.args) === JSON.stringify(testArgs))) h.tests.push(result);
      responses.push({
        functionResponse: {
          id: call.id,
          name: call.name,
          response: { result: result.inconclusive ? "inconclusive" : result.passed ? "hypothesis survived" : "hypothesis FAILED", finding: guard.text(result.finding, result.evidence_ids[0] ?? hypothesis_id), evidence_ids: result.evidence_ids },
        },
      });
    }
    contents.push({ role: "user", parts: responses });
  }
  return steps;
}
