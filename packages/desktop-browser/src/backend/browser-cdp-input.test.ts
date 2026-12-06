import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { PointerPoint } from "./browser-cdp-input";
import {
  dispatchMouseClick,
  dispatchPointerMove,
  dispatchText,
  dispatchTextKey,
} from "./browser-cdp-input";
import type { SendCommand } from "./browser-cdp-values";

interface SentEvent {
  method: string;
  params: DynamicRecord;
}

/** Fake CDP connection recording every dispatched command. */
function fakeSend(): { send: SendCommand; sent: SentEvent[] } {
  const sent: SentEvent[] = [];
  const send: SendCommand = (method, params = {}) =>
    Effect.sync(() => {
      sent.push({ method, params: params as DynamicRecord });
      return {} as DynamicRecord;
    });
  return { send, sent };
}

const immediateRandom = () => 0.42;

function run<E>(effect: Effect.Effect<E, unknown>): Promise<E> {
  return Effect.runPromise(effect as Effect.Effect<E>);
}

describe("dispatchPointerMove", () => {
  it("sweeps intermediate moves and lands exactly on the target", async () => {
    const { send, sent } = fakeSend();
    const target: PointerPoint = { x: 300, y: 200 };
    await run(dispatchPointerMove(send, { x: 0, y: 0 }, target, 0, undefined, immediateRandom));
    const moves = sent.filter((event) => event.method === "Input.dispatchMouseEvent");
    expect(moves.length).toBeGreaterThanOrEqual(4);
    const last = moves[moves.length - 1]?.params;
    expect(last).toMatchObject({ type: "mouseMoved", x: 300, y: 200 });
  });

  it("lands exactly on the target for far distances", async () => {
    const sent: SentEvent[] = [];
    const send: SendCommand = (method, params = {}) =>
      Effect.sync(() => {
        sent.push({ method, params: params as DynamicRecord });
        return {} as DynamicRecord;
      });
    const target: PointerPoint = { x: 500, y: 500 };
    await run(dispatchPointerMove(send, { x: 0, y: 0 }, target, 0, undefined, immediateRandom));
    const moves = sent.filter((event) => event.params.type === "mouseMoved");
    expect(moves.length).toBeGreaterThanOrEqual(2);
    const last = moves[moves.length - 1]?.params;
    expect(last).toMatchObject({ x: 500, y: 500 });
  });
});

describe("dispatchMouseClick", () => {
  it("orders move -> press -> hold -> release", async () => {
    const { send, sent } = fakeSend();
    const target = { x: 120, y: 80 };
    await run(
      dispatchMouseClick(send, target, "left", 1, 0, undefined, { x: 0, y: 0 }, immediateRandom),
    );
    const types = sent.map((event) => event.params.type);
    expect(types.indexOf("mousePressed")).toBeGreaterThan(types.indexOf("mouseMoved"));
    expect(types.indexOf("mouseReleased")).toBeGreaterThan(types.indexOf("mousePressed"));
    expect(types.filter((type) => type === "mousePressed")).toHaveLength(1);
    expect(sent.find((event) => event.params.type === "mouseReleased")?.params).toMatchObject({
      button: "left",
      clickCount: 1,
    });
  });

  it("dispatches double clicks with escalating clickCount", async () => {
    const { send, sent } = fakeSend();
    await run(
      dispatchMouseClick(send, { x: 5, y: 5 }, "left", 2, 0, undefined, undefined, immediateRandom),
    );
    const counts = sent
      .filter((event) => event.params.type === "mousePressed")
      .map((event) => event.params.clickCount);
    expect(counts).toEqual([1, 2]);
  });
});

describe("dispatchText", () => {
  it("keys mapped characters one by one", async () => {
    const { send, sent } = fakeSend();
    await run(dispatchText(send, "abc", undefined, {}, immediateRandom));
    const down = sent.filter((event) => event.params.type === "rawKeyDown");
    const up = sent.filter((event) => event.params.type === "keyUp");
    expect(down.map((event) => event.params.key)).toEqual(["a", "b", "c"]);
    expect(up).toHaveLength(3);
  });

  it("falls back to insertText for long or unmapped text", async () => {
    const { send, sent } = fakeSend();
    await run(dispatchText(send, "สวัสดี", undefined, {}, immediateRandom));
    const inserts = sent.filter((event) => event.method === "Input.insertText");
    expect(inserts.length).toBeGreaterThanOrEqual(1);
    expect(sent.some((event) => event.params.type === "rawKeyDown")).toBe(false);
  });

  it("keys a single unmapped word through insertText without key events", async () => {
    const { send, sent } = fakeSend();
    await run(dispatchText(send, "ท", undefined, {}, immediateRandom));
    expect(sent.some((event) => event.params.type === "rawKeyDown")).toBe(false);
    expect(sent.filter((event) => event.method === "Input.insertText")).toHaveLength(1);
  });
});

describe("dispatchTextKey", () => {
  it("sends down, char and up for one character", async () => {
    const { send, sent } = fakeSend();
    await run(dispatchTextKey(send, "x"));
    expect(sent.map((event) => event.params.type)).toEqual(["rawKeyDown", "char", "keyUp"]);
  });
});
