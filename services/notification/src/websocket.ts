// WebSocket Notification Service
// Pushes real-time updates to connected clients for events, price changes, and alerts.

import { WebSocketServer, WebSocket } from "ws";
import { createServer } from "http";

const LOG_PREFIX = "[NotificationService]";

export interface Notification {
  type: "event" | "price" | "alert" | "liquidation";
  channel: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

export class NotificationService {
  private wss!: WebSocketServer;
  private clients = new Map<string, Set<WebSocket>>();
  private channelsByClient = new Map<WebSocket, Set<string>>();
  private port: number;

  constructor(port = 4200) {
    this.port = port;
  }

  start(): void {
    const server = createServer();
    this.wss = new WebSocketServer({ server });

    this.wss.on("connection", (ws) => {
      ws.on("message", (data) => this.handleMessage(ws, data.toString()));
      ws.on("close", () => this.handleDisconnect(ws));

      // Default channel: all events
      this.subscribe(ws, "all");
    });

    server.listen(this.port, () => {
      process.stdout.write(`${LOG_PREFIX} WebSocket server listening on :${this.port}\n`);
    });
  }

  private handleMessage(ws: WebSocket, raw: string): void {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === "subscribe" && msg.channel) {
        this.subscribe(ws, msg.channel);
      } else if (msg.type === "unsubscribe" && msg.channel) {
        this.unsubscribe(ws, msg.channel);
      }
    } catch {
      // Ignore malformed messages
    }
  }

  private subscribe(ws: WebSocket, channel: string): void {
    if (!this.clients.has(channel)) {
      this.clients.set(channel, new Set());
    }
    this.clients.get(channel)!.add(ws);
    if (!this.channelsByClient.has(ws)) {
      this.channelsByClient.set(ws, new Set());
    }
    this.channelsByClient.get(ws)!.add(channel);
  }

  private unsubscribe(ws: WebSocket, channel: string): void {
    const subscribers = this.clients.get(channel);
    if (!subscribers) return;
    subscribers.delete(ws);
    if (subscribers.size === 0) this.clients.delete(channel);
    this.channelsByClient.get(ws)?.delete(channel);
  }

  private handleDisconnect(ws: WebSocket): void {
    for (const channel of this.channelsByClient.get(ws) ?? []) {
      const subscribers = this.clients.get(channel);
      if (!subscribers) continue;
      subscribers.delete(ws);
      if (subscribers.size === 0) this.clients.delete(channel);
    }
    this.channelsByClient.delete(ws);
  }

  /** Broadcast a notification to all subscribers of a channel. */
  broadcast(notification: Notification): void {
    const msg = JSON.stringify(notification);
    const channels = [notification.channel, "all"];

    for (const channel of channels) {
      const subs = this.clients.get(channel);
      if (!subs) continue;

      for (const ws of subs) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(msg);
        }
      }
    }
  }

  /** Push a cross-chain event notification. */
  notifyEvent(event: { type: string; chain: string; txHash: string; amount: string }): void {
    this.broadcast({
      type: "event",
      channel: `events:${event.chain}`,
      payload: event as any,
      timestamp: new Date().toISOString(),
    });
  }

  /** Push a price update. */
  notifyPrice(asset: string, price: string, change24h: number): void {
    this.broadcast({
      type: "price",
      channel: `prices:${asset}`,
      payload: { asset, price, change24h },
      timestamp: new Date().toISOString(),
    });
  }

  /** Push a liquidation alert. */
  notifyLiquidation(position: { user: string; asset: string; amount: string }): void {
    this.broadcast({
      type: "liquidation",
      channel: "liquidations",
      payload: position as any,
      timestamp: new Date().toISOString(),
    });
  }
}

export const notifications = new NotificationService();
