import express, { type Express, type Request } from "express";
import {
  connectAssistant,
  createAssistantApproval,
  createAssistantToken,
  createDeveloperApp,
  disconnectAssistant,
  editAssistantApproval,
  getAssistantAccess,
  getDeveloperApp,
  listAssistantActivity,
  listAssistantApprovals,
  listAssistantConnections,
  listAssistantTokens,
  listDeveloperApps,
  revokeAssistantToken,
  submitDeveloperAppForReview,
  updateDeveloperAppWebhook,
} from "./db";
import { AssistantPlanRequiredError, OpenAskSlotCapError } from "./planGates";
import { readApprovalCosts } from "./assistantApprovalCost";
import { approvalCostChangedMessage, approvalCostSchema, sameApprovalCost } from "../shared/assistantApprovalCost";
import type { AssistantConnection, AssistantToken } from "../shared/assistant";
import type { AgentAssistantActivityEvent } from "../shared/seekerAgents";
import { AgentSendRefusal, decideAssistantApprovalWithAgentSend } from "./agentSendApproval";

/**
 * D-443 (2), D-2311 (AGENT-ACT-connected-assistants): the person's own connected-assistants, token
 * and activity response views, shared with the agent routes so both answer the same shapes.
 */
export const assistantConnectionsView = (connections: AssistantConnection[]) => ({ connections });
export const assistantTokensView = (tokens: AssistantToken[]) => ({ tokens });
export const assistantActivityView = (activity: AgentAssistantActivityEvent[]) => ({ activity });

type Account = { id: number; openId: string; role?: "user" | "admin" };
type EmailAddress = { emailAddress: string; verification?: { status?: string } | null };
type Identity = { account: Account; primaryEmail?: EmailAddress | null; emailAddresses?: EmailAddress[] };

/**
 * SKIPPY-6: the decision route passes the resume the seeker chose on the card.
 * The plain queue path ignores it; the agent-send path uses it.
 */
type DecideApproval = (
  userId: number,
  approvalId: number,
  decision: "approved" | "declined",
  options?: { attachmentIds?: number[] },
) => Promise<{ id: number; status: "approved" | "declined"; requestId?: number }>;

export type AssistantRouteDeps = {
  resolveIdentity: (req: Request) => Promise<Identity | undefined>;
  recordActivity?: (input: { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number; metadata?: Record<string, string | number | boolean | null | undefined> }) => Promise<void>;
  connectAssistant?: typeof connectAssistant;
  disconnectAssistant?: typeof disconnectAssistant;
  listAssistantConnections?: typeof listAssistantConnections;
  createAssistantToken?: typeof createAssistantToken;
  revokeAssistantToken?: typeof revokeAssistantToken;
  listAssistantTokens?: typeof listAssistantTokens;
  createAssistantApproval?: typeof createAssistantApproval;
  listAssistantApprovals?: typeof listAssistantApprovals;
  decideAssistantApproval?: DecideApproval;
  editAssistantApproval?: typeof editAssistantApproval;
  listAssistantActivity?: typeof listAssistantActivity;
  listDeveloperApps?: typeof listDeveloperApps;
  createDeveloperApp?: typeof createDeveloperApp;
  getDeveloperApp?: typeof getDeveloperApp;
  updateDeveloperAppWebhook?: typeof updateDeveloperAppWebhook;
  submitDeveloperAppForReview?: typeof submitDeveloperAppForReview;
  getAssistantAccess?: typeof getAssistantAccess;
  readApprovalCosts?: typeof readApprovalCosts;
};

const parseId = (raw: string | undefined) => {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : undefined;
};

/** Validation and ownership failures map to 4xx; plan-gate failures to 402. */
function classify(error: unknown): { status: number; message: string } {
  const message = error instanceof Error ? error.message : "We could not complete that";
  if (error instanceof AssistantPlanRequiredError) return { status: 402, message };
  const status = /not available yet/i.test(message) ? 503
    : /not in your account|not connected|already handled|not in your console|expired/i.test(message) ? 404
    : /Enter|Choose|Agree|Describe|valid|name|permissions|URL|urls|note|kind|spend|cover|submit/i.test(message) ? 400
    : /plan|Upgrade|Max/i.test(message) ? 402
    : 500;
  return { status, message };
}

export function registerAssistantRoutes(app: Express, deps: AssistantRouteDeps) {
  const record = (input: Parameters<NonNullable<typeof deps.recordActivity>>[0]) => { void deps.recordActivity?.(input).catch(() => undefined); };
  const doConnect = deps.connectAssistant ?? connectAssistant;
  const doDisconnect = deps.disconnectAssistant ?? disconnectAssistant;
  const listConnections = deps.listAssistantConnections ?? listAssistantConnections;
  const doCreateToken = deps.createAssistantToken ?? createAssistantToken;
  const doRevokeToken = deps.revokeAssistantToken ?? revokeAssistantToken;
  const listTokens = deps.listAssistantTokens ?? listAssistantTokens;
  const doCreateApproval = deps.createAssistantApproval ?? createAssistantApproval;
  const listApprovals = deps.listAssistantApprovals ?? listAssistantApprovals;
  const doDecide: DecideApproval = deps.decideAssistantApproval ?? decideAssistantApprovalWithAgentSend;
  const doEdit = deps.editAssistantApproval ?? editAssistantApproval;
  const listActivity = deps.listAssistantActivity ?? listAssistantActivity;
  const listApps = deps.listDeveloperApps ?? listDeveloperApps;
  const doCreateApp = deps.createDeveloperApp ?? createDeveloperApp;
  const getApp = deps.getDeveloperApp ?? getDeveloperApp;
  const doUpdateWebhook = deps.updateDeveloperAppWebhook ?? updateDeveloperAppWebhook;
  const doSubmitApp = deps.submitDeveloperAppForReview ?? submitDeveloperAppForReview;
  const access = deps.getAssistantAccess ?? getAssistantAccess;
  const readCosts = deps.readApprovalCosts ?? readApprovalCosts;

  app.get("/api/assistants/access", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to manage assistants" });
      // The plan entitlement decides: Land (Focus, Sprint, Concierge) only.
      res.set("Cache-Control", "private, no-store");
      res.json(await access(identity.account.id));
    } catch { res.status(500).json({ error: "We could not check assistant access" }); }
  });

  app.get("/api/assistants/connections", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to see your assistants" });
      res.set("Cache-Control", "private, no-store");
      res.json(assistantConnectionsView(await listConnections(identity.account.id)));
    } catch { res.status(500).json({ error: "We could not load your assistants" }); }
  });

  app.post("/api/assistants/connections", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to connect an assistant" });
      const connection = await doConnect(identity.account.id, { provider: req.body?.provider, appName: req.body?.appName, scopes: req.body?.scopes });
      record({ actorUserId: identity.account.id, action: "assistant.connected", outcome: "success", resourceType: "assistant_connection", resourceId: connection?.id, metadata: { provider: connection?.provider } });
      res.status(201).json({ connection });
    } catch (error) {
      const { status, message } = classify(error);
      res.status(status).json({ error: message });
    }
  });

  app.delete("/api/assistants/connections/:connectionId", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to disconnect assistants" });
      const connectionId = parseId(req.params.connectionId);
      if (!connectionId) return res.status(400).json({ error: "Invalid assistant" });
      const result = await doDisconnect(identity.account.id, connectionId);
      record({ actorUserId: identity.account.id, action: "assistant.disconnected", outcome: "success", resourceType: "assistant_connection", resourceId: connectionId });
      res.json(result);
    } catch (error) {
      const { status, message } = classify(error);
      res.status(status).json({ error: message });
    }
  });

  app.get("/api/assistants/tokens", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to see your tokens" });
      res.set("Cache-Control", "private, no-store");
      res.json(assistantTokensView(await listTokens(identity.account.id)));
    } catch { res.status(500).json({ error: "We could not load your tokens" }); }
  });

  app.post("/api/assistants/tokens", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to create a token" });
      const token = await doCreateToken(identity.account.id, { name: req.body?.name });
      record({ actorUserId: identity.account.id, action: "assistant.token_created", outcome: "success", resourceType: "assistant_token", resourceId: token.id, metadata: { prefix: token.prefix } });
      res.status(201).json({ token });
    } catch (error) {
      const { status, message } = classify(error);
      res.status(status).json({ error: message });
    }
  });

  app.delete("/api/assistants/tokens/:tokenId", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to revoke tokens" });
      const tokenId = parseId(req.params.tokenId);
      if (!tokenId) return res.status(400).json({ error: "Invalid token" });
      const result = await doRevokeToken(identity.account.id, tokenId);
      record({ actorUserId: identity.account.id, action: "assistant.token_revoked", outcome: "success", resourceType: "assistant_token", resourceId: tokenId });
      res.json(result);
    } catch (error) {
      const { status, message } = classify(error);
      res.status(status).json({ error: message });
    }
  });

  app.get("/api/assistants/approvals", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to review approvals" });
      const approvals = await listApprovals(identity.account.id);
      // #644: each pending ask carries what it would charge if approved now, so the card
      // shows the cost the decision route will hold the owner to.
      const costs = await readCosts(identity.account.id, approvals.filter(approval => approval.status === "pending" && approval.kind === "ask_send").map(approval => approval.id));
      res.set("Cache-Control", "private, no-store");
      res.json({ approvals: approvals.map(approval => { const cost = costs.get(approval.id); return cost ? { ...approval, cost } : approval; }) });
    } catch { res.status(500).json({ error: "We could not load your approvals" }); }
  });

  app.post("/api/assistants/approvals", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to create an approval" });
      const approval = await doCreateApproval(identity.account.id, {
        kind: req.body?.kind, provider: req.body?.provider, connectionId: req.body?.connectionId,
        companyDomain: req.body?.companyDomain, role: req.body?.role, note: req.body?.note,
        creditCount: req.body?.creditCount, slotCount: req.body?.slotCount,
      });
      record({ actorUserId: identity.account.id, action: "assistant.approval_requested", outcome: "success", resourceType: "assistant_approval", resourceId: approval.id, metadata: { kind: approval.kind, provider: approval.provider } });
      res.status(201).json({ approval });
    } catch (error) {
      const { status, message } = classify(error);
      res.status(status).json({ error: message });
    }
  });

  app.patch("/api/assistants/approvals/:approvalId", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to edit this approval" });
      const approvalId = parseId(req.params.approvalId);
      if (!approvalId) return res.status(400).json({ error: "Invalid approval" });
      const edited = await doEdit(identity.account.id, approvalId, { note: req.body?.note });
      res.json({ approval: edited });
    } catch (error) {
      const { status, message } = classify(error);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/assistants/approvals/:approvalId/decision", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to decide this approval" });
      const approvalId = parseId(req.params.approvalId);
      if (!approvalId) return res.status(400).json({ error: "Invalid approval" });
      const decision = req.body?.decision === "approved" || req.body?.decision === "declined" ? req.body.decision : null;
      if (!decision) return res.status(400).json({ error: "Choose approve or decline" });
      // #644: an approve that would charge runs only at the cost the owner saw. A missing or
      // different cost is answered 409 with the current one before anything is charged, and the
      // approval stays pending, so re-approving at the new cost never loops. The cost depends only
      // on the stored job link and the deploy-time ASK_LEVEL_COST flag, so the one window left is a
      // flag flip between this read and the executor's, which no user can trigger.
      if (decision === "approved") {
        const current = (await readCosts(identity.account.id, [approvalId])).get(approvalId);
        const shown = approvalCostSchema.safeParse(req.body?.expectedCost);
        if (current && (!shown.success || !sameApprovalCost(shown.data, current))) {
          record({ actorUserId: identity.account.id, action: "assistant.approval_cost_changed", outcome: "denied", resourceType: "assistant_approval", resourceId: approvalId, metadata: { shownCost: shown.success ? shown.data.cost : null, shownLevel: shown.success ? shown.data.level : null, cost: current.cost, level: current.level } });
          return res.status(409).json({ error: approvalCostChangedMessage(current), code: "cost_changed", cost: current });
        }
      }
      // SKIPPY-6: the card's resume choice. Only the agent-send path reads it, and
      // the plain queue path keeps its exact three-argument call.
      const attachmentIds = Array.isArray(req.body?.attachmentIds)
        ? (req.body.attachmentIds as unknown[]).filter((value): value is number => typeof value === "number" && Number.isInteger(value) && value > 0).slice(0, 5)
        : undefined;
      const result = attachmentIds?.length
        ? await doDecide(identity.account.id, approvalId, decision, { attachmentIds })
        : await doDecide(identity.account.id, approvalId, decision);
      record({ actorUserId: identity.account.id, action: `assistant.approval_${decision}`, outcome: "success", resourceType: "assistant_approval", resourceId: approvalId, metadata: { kind: req.body?.kind } });
      res.json({ approval: result });
    } catch (error) {
      // An approved ask runs the same open-ask slot cap as the in-app form; the approval stays pending.
      if (error instanceof OpenAskSlotCapError) return res.status(409).json({ error: error.message, code: error.code, slots: error.slots });
      // SKIPPY-6: a refused agent send says why in plain words and spends nothing.
      if (error instanceof AgentSendRefusal) {
        const status = error.code === "grant" ? 403 : error.code === "limit" ? 429 : error.code === "needs_referrals" ? 402 : 409;
        return res.status(status).json({ error: error.message, code: error.code });
      }
      const { status, message } = classify(error);
      res.status(status).json({ error: message });
    }
  });

  app.get("/api/assistants/activity", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to see assistant activity" });
      res.set("Cache-Control", "private, no-store");
      res.json(assistantActivityView(await listActivity(identity.account.id)));
    } catch { res.status(500).json({ error: "We could not load assistant activity" }); }
  });

  app.get("/api/developer-apps", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to see your apps" });
      res.set("Cache-Control", "private, no-store");
      res.json({ apps: await listApps(identity.account.id) });
    } catch { res.status(500).json({ error: "We could not load your apps" }); }
  });

  app.post("/api/developer-apps", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to register an app" });
      const appRow = await doCreateApp(identity.account.id, {
        name: req.body?.name, kind: req.body?.kind, description: req.body?.description,
        website: req.body?.website, redirectUrls: req.body?.redirectUrls, scopes: req.body?.scopes,
        agreeToTerms: req.body?.agreeToTerms === true,
      });
      record({ actorUserId: identity.account.id, action: "developer.app_registered", outcome: "success", resourceType: "developer_app", resourceId: appRow?.id, metadata: { kind: appRow?.kind } });
      res.status(201).json({ app: appRow });
    } catch (error) {
      const { status, message } = classify(error);
      res.status(status).json({ error: message });
    }
  });

  app.get("/api/developer-apps/:appId", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to see this app" });
      const appId = parseId(req.params.appId);
      if (!appId) return res.status(400).json({ error: "Invalid app" });
      const appRow = await getApp(identity.account.id, appId);
      if (!appRow) return res.status(404).json({ error: "This app is not in your console" });
      res.json({ app: appRow });
    } catch (error) {
      const { status, message } = classify(error);
      res.status(status).json({ error: message });
    }
  });

  app.put("/api/developer-apps/:appId/webhook", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to change this app" });
      const appId = parseId(req.params.appId);
      if (!appId) return res.status(400).json({ error: "Invalid app" });
      const result = await doUpdateWebhook(identity.account.id, appId, { webhookUrl: req.body?.webhookUrl });
      record({ actorUserId: identity.account.id, action: "developer.webhook_updated", outcome: "success", resourceType: "developer_app", resourceId: appId });
      res.json(result);
    } catch (error) {
      const { status, message } = classify(error);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/developer-apps/:appId/submit", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to submit this app" });
      const appId = parseId(req.params.appId);
      if (!appId) return res.status(400).json({ error: "Invalid app" });
      const result = await doSubmitApp(identity.account.id, appId);
      record({ actorUserId: identity.account.id, action: "developer.app_submitted", outcome: "success", resourceType: "developer_app", resourceId: appId });
      res.json({ app: result });
    } catch (error) {
      const { status, message } = classify(error);
      res.status(status).json({ error: message });
    }
  });
}
