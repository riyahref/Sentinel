import { FakeProvider, toolCall } from "../model/fake";

/**
 * Uses both rounds of tools and then repeats what the fixed rules suggest. It says nothing about the quality of a
 * model; it only shows that a whole run works, and how large it gets.
 */
export const createFakeModel = () =>
  new FakeProvider((request) => {
    const user = request.messages.find(({ role }) => role === "user")!.content;
    if (request.tools) {
      const rounds = request.messages.filter(({ role }) => role === "assistant").length;
      return rounds === 0
        ? { toolCalls: [toolCall("get_check_history", { service: "SVC1", minutesBefore: 120 }), toolCall("get_issues", { service: "SVC1", minutesBefore: 1440 })] }
        : { toolCalls: [toolCall("get_related_incidents", { service: "SVC1", minutesBefore: 2880 }), toolCall("search_runbooks", { query: "restart rollback database" })] };
    }
    const [, category, ids] = /suggest: (\w+)(?: \(([^)]*)\))?\./.exec(user)!;
    const evidence = ids?.split(", ") ?? [];
    return {
      text: JSON.stringify({
        category, categoryEvidence: evidence, summary: "Repeats the fixed rules.", confidence: evidence.length ? "medium" : "low",
        claims: evidence.length ? [{ text: "What the fixed rules found", evidence }] : [], alternatives: [],
        nextSteps: [{ text: "Look at the evidence", runbookEvidence: null }], missingEvidence: [],
      }),
    };
  });
