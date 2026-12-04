
"use strict";

const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");
const path = require("path");
const DurakGame = require("./game");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: process.env.CLIENT_ORIGIN || "*",
    methods: ["GET", "POST"]
  }
});

const PORT = process.env.PORT || 3000;
const rooms = new Map();

app.use(express.static(path.join(__dirname)));

app.get("/health", (req, res) => {
  res.json({ status: "ok", service: "Durak Club" });
});

function generateCode() {
  let code;

  do {
    code = crypto.randomBytes(4)
      .toString("hex")
      .substring(0, 6)
      .toUpperCase();
  } while (rooms.has(code));

  return code;
}

function cleanName(name) {
  if (typeof name !== "string") return null;

  const value = name.trim();

  if (!value || value.length > 20) return null;

  return value;
}

function getPublicRoom(room) {
  const players = [...room.players.values()];

  return {
    code: room.code,
    mode: room.mode,
    started: room.started,
    players: players.map(player => ({
      name: player.name,
      ready: player.ready
    })),
    canStart:
      room.started === false &&
      players.length >= 2 &&
      players.every(player => player.ready)
  };
}

function updateRoom(room) {
  io.to(room.code).emit("room-update", getPublicRoom(room));
}

function sendGameStates(room, initial = false) {
  if (!room.game) return;

  for (const [socketId, player] of room.players) {
    const socket = io.sockets.sockets.get(socketId);

    if (!socket) continue;

    const privateState = room.game.getPrivateState(socketId);

    if (initial) {
      socket.emit("game-started", privateState);
    } else {
      socket.emit("game-update", privateState);
    }
  }

  if (room.game.finished) {
    const winner = room.game.players.find(
      player => player.id === room.game.winner
    );

    io.to(room.code).emit("game-over", {
      winner: winner ? winner.name : null,
      message: room.game.message
    });
  }
}

function getRoom(code) {
  if (typeof code !== "string") return null;
  return rooms.get(code.toUpperCase()) || null;
}

io.on("connection", socket => {

  console.log("Spieler verbunden:", socket.id);

  // SPIEL ERSTELLEN
  socket.on("create-room", data => {
    try {
      const name = cleanName(data?.name);
      const mode = data?.mode === "schiebe" ? "schiebe" : "classic";

      if (!name) {
        return socket.emit("room-error", "Ungültiger Spielername.");
      }

      const code = generateCode();

      const room = {
        code,
        mode,
        host: socket.id,
        players: new Map(),
        started: false,
        game: null
      };

      room.players.set(socket.id, {
        name,
        ready: true
      });

      rooms.set(code, room);
      socket.join(code);

      socket.emit("room-created", getPublicRoom(room));
      updateRoom(room);

      console.log("Raum erstellt:", code);

    } catch (error) {
      socket.emit("room-error", "Raum konnte nicht erstellt werden.");
    }
  });

  // SPIEL BEITRETEN
  socket.on("join-room", data => {
    try {
      const name = cleanName(data?.name);
      const code = typeof data?.code === "string"
        ? data.code.toUpperCase().trim()
        : "";

      if (!name || !code) {
        return socket.emit("room-error", "Bitte überprüfe deine Angaben.");
      }

      const room = getRoom(code);

      if (!room || room.started) {
        return socket.emit("room-error", "Raum nicht gefunden oder Spiel läuft bereits.");
      }

      const duplicate = [...room.players.values()].some(
        player => player.name.toLowerCase() === name.toLowerCase()
      );

      if (duplicate) {
        return socket.emit("room-error", "Dieser Name wird bereits verwendet.");
      }

      room.players.set(socket.id, {
        name,
        ready: false
      });

      socket.join(code);

      socket.emit("room-joined", getPublicRoom(room));
      updateRoom(room);

      console.log(name, "ist Raum", code, "beigetreten.");

    } catch (error) {
      socket.emit("room-error", "Beitritt fehlgeschlagen.");
    }
  });

  // BEREITSCHAFT
  socket.on("player-ready", data => {
    const room = getRoom(data?.code);
    const player = room?.players.get(socket.id);

    if (!room || !player || room.started) return;

    player.ready = data.ready === true;

    updateRoom(room);
  });

  // SPIEL STARTEN
  socket.on("start-game", data => {
    try {
      const room = getRoom(data?.code);

      if (!room) {
        return socket.emit("room-error", "Raum nicht gefunden.");
      }

      if (room.host !== socket.id) {
        return socket.emit("room-error", "Nur der Ersteller darf starten.");
      }

      if (room.started) {
        return socket.emit("room-error", "Das Spiel läuft bereits.");
      }

      const players = [...room.players.entries()];

      if (players.length < 2) {
        return socket.emit("room-error", "Mindestens zwei Spieler benötigt.");
      }

      if (!players.every(([, player]) => player.ready)) {
        return socket.emit("room-error", "Noch nicht alle Spieler sind bereit.");
      }

      room.game = new DurakGame(
        players.map(([id, player]) => ({
          id,
          name: player.name
        })),
        room.mode
      );

      room.started = true;

      sendGameStates(room, true);
      updateRoom(room);

      console.log("Spiel gestartet:", room.code);

    } catch (error) {
      console.error(error);
      socket.emit("room-error", "Das Spiel konnte nicht gestartet werden.");
    }
  });

  // KARTE SPIELEN
  socket.on("play-card", data => {
    try {
      const room = getRoom(data?.code);

      if (!room || !room.started || !room.game) {
        return socket.emit("game-error", "Kein aktives Spiel gefunden.");
      }

      if (typeof data.cardId !== "string") {
        return socket.emit("game-error", "Ungültige Karte.");
      }

      room.game.play(socket.id, data.cardId);

      sendGameStates(room);

    } catch (error) {
      socket.emit("game-error", error.message || "Spielzug nicht möglich.");
    }
  });

  // KARTEN AUFNEHMEN
  socket.on("draw-cards", data => {
    try {
      const room = getRoom(data?.code);

      if (!room || !room.game || !room.started) return;

      room.game.pickup(socket.id);
      sendGameStates(room);

    } catch (error) {
      socket.emit("game-error", error.message || "Karten konnten nicht aufgenommen werden.");
    }
  });

  // SPIEL VERLASSEN
  socket.on("leave-room", data => {
    const room = getRoom(data?.code);
    if (!room || !room.players.has(socket.id)) return;

    removePlayer(room, socket.id);
  });

  // VERBINDUNG GETRENNT
  socket.on("disconnect", () => {
    for (const room of rooms.values()) {
      if (room.players.has(socket.id)) {
        removePlayer(room, socket.id);
      }
    }

    console.log("Spieler getrennt:", socket.id);
  });

});

function removePlayer(room, socketId) {
  room.players.delete(socketId);

  const socket = io.sockets.sockets.get(socketId);
  if (socket) socket.leave(room.code);

  if (room.players.size === 0) {
    rooms.delete(room.code);
    console.log("Raum gelöscht:", room.code);
    return;
  }

  if (room.host === socketId) {
    room.host = room.players.keys().next().value;
  }

  // Ein gestartetes Spiel wird bei Verbindungsverlust beendet,
  // damit keine Runde mit einem nicht erreichbaren Spieler hängt.
  if (room.started) {
    room.started = false;
    room.game = null;

    for (const player of room.players.values()) {
      player.ready = false;
    }

    io.to(room.code).emit(
      "room-error",
      "Ein Spieler hat die Verbindung verloren. Bitte startet eine neue Runde."
    );
  }

  updateRoom(room);
}

server.listen(PORT, "0.0.0.0", () => {
  console.log("--------------------------------");
  console.log("       DURAK CLUB SERVER");
  console.log("--------------------------------");
  console.log(`Server läuft auf Port ${PORT}`);
  console.log(`Lokal: http://localhost:${PORT}`);
});
