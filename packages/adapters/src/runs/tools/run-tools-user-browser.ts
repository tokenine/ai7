import { randomUUID } from "node:crypto";
import { redactSecrets } from "@rakazo/core";
import type { HostBrowserToolCall } from "../../computers/host/host-computer-protocol.js";
import { USER_BROWSER_TOOLS } from "../../computers/host/user-browser-tools.js";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import {
  connectedUserComputer,
  lastValue,
  requestedComputer,
  TARGET_UNAVAILABLE,
} from "./run-tools-user-computer.js";

export { USER_BROWSER_TOOLS };

const USER_BROWSER_UNAVAILABLE =
  'The built-in browser is not available. It lives in the owner\'s Rakazo desktop app: ask them to open the app, sign in, and turn on "Let bots use this computer" in its settings.';

/** One browser-family tool call: forward it to the desktop's browser host. */
export function userBrowserTool(ctx: RunContext, call: ToolCall) {
  const target = requestedComputer(call.args);
  if (target.error) return call.finish({ error: target.error });
  return userBrowserDispatch(ctx, call, target.computerId);
}

async function userBrowserDispatch(ctx: RunContext, call: ToolCall, computerId?: string) {
  const connected = await connectedUserComputer(ctx, computerId);
  if (!connected)
    return call.finish({
      error: computerId ? TARGET_UNAVAILABLE : USER_BROWSER_UNAVAILABLE,
    });
  if ("error" in connected) return call.finish(connected);
  const { owner, devices } = connected;
  const { deviceId } = connected.device;
  const { signal } = ctx.context;
  const browserCall: HostBrowserToolCall = {
    threadId: ctx.thread.id,
    turnId: ctx.runId,
    callId: randomUUID(),
    tool: browserToolName(call.name),
    arguments: call.args,
  };
  try {
    const result = await lastValue(
      devices.request<DynamicToolResultShape>(
        owner,
        { method: "browserTool", botId: ctx.bot.id, runId: ctx.runId, call: browserCall },
        signal,
        deviceId,
      ),
    );
    return call.finish(browserToolResult(ctx, result));
  } catch (error) {
    if (signal.aborted) throw error;
    const reason = redactSecrets(
      error instanceof Error ? error.message : "the browser call failed",
      ctx.secrets,
    );
    return call.finish({ error: `The built-in browser did not finish: ${reason}` });
  }
}

/** "user_browser_click" → the browser host's own tool name "click". */
function browserToolName(name: string): string {
  const short = name.replace(/^user_browser_/, "");
  if (short === name) throw new Error(`Not a built-in browser tool: ${name}`);
  return short;
}

interface DynamicToolResultShape {
  success: boolean;
  contentItems: Array<
    { type: "inputText"; text: string } | { type: "inputImage"; imageUrl: string }
  >;
}

/** Snapshot text and images flow through as-is (browser host already applies its budgets). */
function browserToolResult(ctx: RunContext, result: DynamicToolResultShape) {
  const text: string[] = [];
  let image: { type: "image"; data: string; mimeType: string } | undefined;
  for (const item of result.contentItems ?? []) {
    if (item.type === "inputText") text.push(redactSecrets(item.text, ctx.secrets));
    else if (!image) {
      const parsed = /^data:([^;,]+);base64,(.*)$/s.exec(item.imageUrl);
      if (parsed && (!ctx.computer || ctx.computer.acceptsImages))
        image = { type: "image", data: parsed[2]!, mimeType: parsed[1]! };
    }
  }
  if (!result.success && text.length)
    return {
      kind: "agent_tool_result",
      content: [{ type: "text", text: text.join("\n") }],
      details: { failed: true },
    };
  return {
    kind: "agent_tool_result",
    content: [
      { type: "text", text: text.join("\n") || "(empty result)" },
      ...(image ? [{ type: "image" as const, data: image.data, mimeType: image.mimeType }] : []),
    ],
    details: {},
  };
}
