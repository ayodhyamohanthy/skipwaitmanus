import { describe, expect, it } from "vitest";
import { MCP_TOOL_NAMES } from "../../../../server/mcpServer";
import { DOCUMENTED_MCP_TOOLS } from "./mcpTools";

describe("documented MCP tools", () => {
  it("lists exactly the tools the live MCP endpoint exposes, in the same order", () => {
    expect(DOCUMENTED_MCP_TOOLS.map(([name]) => name)).toEqual([...MCP_TOOL_NAMES]);
  });

  it("gives every tool a plain description", () => {
    for (const [, description] of DOCUMENTED_MCP_TOOLS) expect(description.trim().length).toBeGreaterThan(10);
  });

  it("describes attaching work to a referral request, never an ask", () => {
    const resumes = DOCUMENTED_MCP_TOOLS.find(([name]) => name === "list_my_resumes")?.[1] ?? "";
    expect(resumes).toContain("attach to a referral request");
    expect(resumes).not.toMatch(/\ban ask\b/i);
  });

  // COPY-credit-words-pages (D-173, D-180, D-787): propose_ask drafts a referral request, not credit or a draft ask.
  it("describes propose_ask as a draft referral request with approval, never credit or a draft ask", () => {
    const propose = DOCUMENTED_MCP_TOOLS.find(([name]) => name === "propose_ask")?.[1] ?? "";
    expect(propose).toContain("draft referral request");
    expect(propose).not.toMatch(/credit/i);
    expect(propose).not.toMatch(/draft ask/i);
    expect(propose).toMatch(/approve/i);
  });
});
