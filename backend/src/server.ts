import cors from "cors";
import express from "express";
import http from "node:http";
import { WebSocketServer } from "ws";
import { config } from "./config.js";
import { roomManager } from "./rooms/RoomManager.js";
import { handleConnection } from "./ws/handlers.js";

export function startServer(): void {
  const app = express();
  app.use(cors());
  app.use(express.json());

  // REST: create + inspect rooms
  app.post("/api/rooms", (_req, res) => {
    const room = roomManager.createRoom(config.maxPlayersPerRoom);
    res.json({ code: room.code, maxPlayers: room.maxPlayers });
  });

  app.get("/api/rooms/:code", (req, res) => {
    const room = roomManager.get(String(req.params.code));
    if (!room) {
      res.status(404).json({ error: "room not found" });
      return;
    }
    res.json({ code: room.code, players: room.publicList, maxPlayers: room.maxPlayers });
  });

  const server = http.createServer(app);

  // WS: /ws upgrade → connection handler
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const { pathname } = new URL(req.url ?? "/", "http://localhost");
    if (pathname !== "/ws") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => handleConnection(ws));
  });

  server.listen(config.port, () => {
    console.log(`[am-i] api + ws listening on http://localhost:${config.port}`);
    console.log(`[am-i] rooms hold up to ${config.maxPlayersPerRoom} players`);
    console.log(
      config.ai.apiKey && config.ai.model
        ? `[am-i] ai enabled (${config.ai.model})`
        : "[am-i] ai not configured — running in decoy mode",
    );
  });
}
