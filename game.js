
"use strict";

const SUITS = ["♠", "♥", "♦", "♣"];
const VALUES = ["6", "7", "8", "9", "10", "J", "Q", "K", "A"];

class DurakGame {
  constructor(players, mode = "classic") {
    if (!Array.isArray(players) || players.length < 2) {
      throw new Error("Mindestens zwei Spieler werden benötigt.");
    }

    this.mode = mode === "schiebe" ? "schiebe" : "classic";
    this.players = players.map((player, index) => ({
      id: player.id,
      name: player.name,
      hand: [],
      index
    }));

    this.deck = [];
    this.trump = null;
    this.discard = [];
    this.table = [];
    this.attacker = 0;
    this.defender = 1;
    this.phase = "attack";
    this.finished = false;
    this.winner = null;
    this.message = "Das Spiel beginnt!";

    this.createDeck();
    this.shuffle();
    this.dealCards();
  }

  createDeck() {
    // Für größere Gruppen werden weitere Decks hinzugefügt.
    const deckCount = Math.max(1, Math.ceil(this.players.length / 6));

    for (let d = 0; d < deckCount; d++) {
      for (const suit of SUITS) {
        for (const value of VALUES) {
          this.deck.push({
            id: `${d}-${suit}-${value}`,
            suit,
            value
          });
        }
      }
    }
  }

  shuffle() {
    for (let i = this.deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.deck[i], this.deck[j]] = [this.deck[j], this.deck[i]];
    }
  }

  dealCards() {
    for (const player of this.players) {
      for (let i = 0; i < 6; i++) {
        const card = this.deck.pop();
        if (card) player.hand.push(card);
      }
    }

    this.trump = this.deck[this.deck.length - 1] || null;
    this.message = `${this.players[this.attacker].name} greift zuerst an.`;
  }

  player(id) {
    return this.players.find(p => p.id === id);
  }

  nextIndex(index) {
    return (index + 1) % this.players.length;
  }

  rank(value) {
    return VALUES.indexOf(value);
  }

  beats(defense, attack) {
    if (defense.suit === attack.suit) {
      return this.rank(defense.value) > this.rank(attack.value);
    }

    return defense.suit === this.trump.suit &&
      attack.suit !== this.trump.suit;
  }

  canAttack(player, card) {
    if (this.finished || !player.hand.some(c => c.id === card.id)) {
      return false;
    }

    if (player.id === this.players[this.defender].id) {
      return false;
    }

    if (this.table.length === 0) {
      return player.index === this.attacker;
    }

    const valuesOnTable = this.table.flatMap(pair => [
      pair.attack.value,
      ...(pair.defense ? [pair.defense.value] : [])
    ]);

    return valuesOnTable.includes(card.value);
  }

  attackCard(playerId, cardId) {
    const player = this.player(playerId);
    if (!player || this.finished || this.phase !== "attack") {
      throw new Error("Angriff momentan nicht möglich.");
    }

    const card = player.hand.find(c => c.id === cardId);
    if (!card || !this.canAttack(player, card)) {
      throw new Error("Diese Karte darf hier nicht gespielt werden.");
    }

    if (this.table.length >= 6) {
      throw new Error("Maximal sechs Angriffskarten pro Runde.");
    }

    if (this.table.length >= this.players[this.defender].hand.length) {
      throw new Error("Der Verteidiger hat nicht genügend Karten.");
    }

    player.hand = player.hand.filter(c => c.id !== cardId);
    this.table.push({ attack: card, defense: null });

    this.phase = "defend";
    this.message = `${player.name} greift mit ${card.value} an.`;

    return this.getState();
  }

  defendCard(playerId, cardId) {
    const player = this.player(playerId);

    if (!player || player.index !== this.defender ||
        this.finished || this.phase !== "defend") {
      throw new Error("Du bist momentan nicht an der Reihe.");
    }

    const card = player.hand.find(c => c.id === cardId);
    if (!card) throw new Error("Karte nicht gefunden.");

    const openAttack = this.table.find(pair => !pair.defense);

    if (!openAttack || !this.beats(card, openAttack.attack)) {
      throw new Error("Diese Karte kann den Angriff nicht abwehren.");
    }

    player.hand = player.hand.filter(c => c.id !== cardId);
    openAttack.defense = card;

    this.message = `${player.name} verteidigt mit ${card.value}.`;

    // Eine erfolgreiche Verteidigung beendet diese Einzelrunde.
    this.finishRound(true);

    return this.getState();
  }

  transferAttack(playerId, cardId) {
    if (this.mode !== "schiebe") {
      throw new Error("Weiterschieben gibt es nur in Schiebe-Durak.");
    }

    const player = this.player(playerId);

    if (!player || player.index !== this.defender ||
        this.phase !== "defend" || this.table.length === 0) {
      throw new Error("Weiterschieben momentan nicht möglich.");
    }

    const card = player.hand.find(c => c.id === cardId);
    const openAttack = this.table.find(pair => !pair.defense);

    if (!card || !openAttack || card.value !== openAttack.attack.value) {
      throw new Error("Du brauchst eine Karte mit demselben Wert.");
    }

    const nextDefender = this.nextIndex(this.defender);

    if (nextDefender === this.attacker ||
        this.players[nextDefender].hand.length < this.table.length + 1) {
      throw new Error("Der Angriff kann nicht weitergeschoben werden.");
    }

    player.hand = player.hand.filter(c => c.id !== cardId);
    this.table.push({ attack: card, defense: null });

    this.attacker = this.defender;
    this.defender = nextDefender;

    this.message = `${player.name} schiebt den Angriff weiter!`;

    return this.getState();
  }

  pickup(playerId) {
    const player = this.player(playerId);

    if (!player || player.index !== this.defender ||
        this.phase !== "defend") {
      throw new Error("Du kannst momentan keine Karten aufnehmen.");
    }

    for (const pair of this.table) {
      player.hand.push(pair.attack);
      if (pair.defense) player.hand.push(pair.defense);
    }

    this.table = [];
    this.finishRound(false);

    return this.getState();
  }

  finishRound(defended) {
    if (!defended) {
      this.message = `${this.players[this.defender].name} nimmt die Karten auf.`;
    } else {
      this.message = "Angriff erfolgreich abgewehrt!";
      this.discard.push(...this.table.flatMap(pair =>
        pair.defense ? [pair.attack, pair.defense] : [pair.attack]
      ));
      this.table = [];
    }

    const oldAttacker = this.attacker;
    const oldDefender = this.defender;

    // Nach einer erfolgreichen Abwehr wird der Verteidiger Angreifer.
    this.attacker = defended
      ? oldDefender
      : this.nextIndex(oldDefender);

    this.defender = this.nextIndex(this.attacker);

    this.phase = "attack";

    this.refillHands();
    this.checkWinner();

    if (!this.finished) {
      this.message += ` Nächster Angriff: ${this.players[this.attacker].name}.`;
    }
  }

  refillHands() {
    const order = [];

    order.push(this.attacker);

    let index = this.nextIndex(this.attacker);
    while (index !== this.attacker) {
      order.push(index);
      index = this.nextIndex(index);
    }

    for (const index of order) {
      const player = this.players[index];

      while (player.hand.length < 6 && this.deck.length > 0) {
        player.hand.push(this.deck.pop());
      }
    }
  }

  checkWinner() {
    if (this.deck.length > 0) return;

    const active = this.players.filter(p => p.hand.length > 0);

    if (active.length === 1) {
      this.finished = true;
      this.winner = active[0].id;
      this.message = `${active[0].name} hat gewonnen!`;
    } else if (active.length === 0) {
      this.finished = true;
      this.message = "Unentschieden!";
    }
  }

  getState() {
    return {
      mode: this.mode,
      phase: this.phase,
      attacker: this.players[this.attacker].id,
      defender: this.players[this.defender].id,
      trump: this.trump,
      deckCount: this.deck.length,
      table: this.table,
      players: this.players.map(p => ({
        id: p.id,
        name: p.name,
        cardCount: p.hand.length
      })),
      message: this.message,
      finished: this.finished,
      winner: this.winner
    };
  }

  getPrivateState(playerId) {
    const player = this.player(playerId);
    if (!player) return null;

    return {
      ...this.getState(),
      cards: player.hand
    };
  }

  play(playerId, cardId) {
    if (this.phase === "attack") {
      return this.attackCard(playerId, cardId);
    }

    if (this.mode === "schiebe") {
      const player = this.player(playerId);
      const card = player?.hand.find(c => c.id === cardId);
      const openAttack = this.table.find(pair => !pair.defense);

      if (player?.index === this.defender &&
          card && openAttack &&
          card.value === openAttack.attack.value) {
        return this.transferAttack(playerId, cardId);
      }
    }

    return this.defendCard(playerId, cardId);
  }
}

module.exports = DurakGame;
