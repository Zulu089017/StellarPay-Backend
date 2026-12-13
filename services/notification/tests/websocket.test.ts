import { describe, it, expect, beforeEach, afterEach } from "vitest";
import WebSocket from "ws";
import { NotificationService } from "../src/websocket.js";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let service: NotificationService;
let port: number;
let clients: WebSocket[];

beforeEach(async () => {
  service = new NotificationService(0);
  port = await service.start();
  clients = [];
});

afterEach(async () => {
  for (const client of clients) client.terminate();
  await service.stop();
});

async function connect(): Promise<WebSocket> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  clients.push(ws);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  ws.on("error", () => {});
  return ws;
}

function nextMessage(ws: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    ws.once("message", (data) => resolve(JSON.parse(data.toString())));
  });
}

describe("NotificationService", () => {
  it("delivers a broadcast to a connected client", async () => {
    const ws = await connect();
    const received = nextMessage(ws);

    service.notifyEvent({
      type: "WrapCompleted",
      chain: "ethereum",
      txHash: "0xabc",
      amount: "1000",
    });

    const msg = await received;
    expect(msg.type).toBe("event");
    expect(msg.channel).toBe("events:ethereum");
    expect(msg.payload).toMatchObject({ chain: "ethereum", txHash: "0xabc" });
  });

  it("fans out one notification to every connected client", async () => {
    const [a, b] = await Promise.all([connect(), connect()]);
    const [first, second] = [nextMessage(a), nextMessage(b)];

    service.notifyPrice("XLM", "0.42", 1.5);

    const [ma, mb] = await Promise.all([first, second]);
    expect(ma.channel).toBe("prices:XLM");
    expect(mb.channel).toBe("prices:XLM");
    expect(mb.payload).toMatchObject({ asset: "XLM", price: "0.42" });
  });

  it("stops delivering after a client unsubscribes from all", async () => {
    const ws = await connect();
    ws.send(JSON.stringify({ type: "unsubscribe", channel: "all" }));
    await delay(50);

    const received: unknown[] = [];
    ws.on("message", (data) => received.push(JSON.parse(data.toString())));
    service.notifyLiquidation({ user: "G...", asset: "XLM", amount: "10" });
    await delay(50);

    expect(received).toHaveLength(0);
  });

  it("delivers to a named channel after subscribing", async () => {
    const ws = await connect();
    ws.send(JSON.stringify({ type: "subscribe", channel: "prices:XLM" }));
    await delay(50);

    const received = nextMessage(ws);
    service.notifyPrice("XLM", "0.5", 2);
    expect((await received).channel).toBe("prices:XLM");
  });

  it("does not crash when broadcasting after a client disconnects", async () => {
    const ws = await connect();
    const closed = new Promise<void>((resolve) => ws.once("close", () => resolve()));
    ws.close();
    await closed;

    expect(() =>
      service.notifyEvent({ type: "x", chain: "ethereum", txHash: "0x1", amount: "1" }),
    ).not.toThrow();
  });

  it("ignores malformed messages and keeps serving", async () => {
    const ws = await connect();
    ws.send("this is not json");
    await delay(25);

    const received = nextMessage(ws);
    service.notifyPrice("USDC", "1.00", 0);
    expect((await received).type).toBe("price");
  });
});
