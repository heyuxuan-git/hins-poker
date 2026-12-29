import { createDeck, shuffle } from './deck.js';
import { evaluateHand, compareEval } from './evaluator.js';
import { decideAiAction } from './ai.js';
import { playCheck, playChips, playAllIn } from './audio.js';

const STARTING_STACK = 2000;
const SMALL_BLIND = 10;
const BIG_BLIND = 20;
const CHIP_UNIT = 10;
const AI_THINK_MIN = 1400;
const AI_THINK_VAR = 1200;
export const ACTION_TIMEOUT_MS = 30000;

const PERSONALITIES = ['balanced', 'aggressive', 'tight', 'maniac', 'tight', 'aggressive'];

export class PokerGame {
  constructor(onUpdate) {
    this.onUpdate = onUpdate || (() => {});
    this.heroSeat = 0;
    this.players = [
      { id: 0, name: '你', stack: STARTING_STACK, isHero: true, isAI: false, cards: [], bet: 0, totalBet: 0, folded: false, allIn: false, acted: false, seat: 'bottom-right', avatar: 'hero', cardsOpen: false },
      { id: 1, name: '陈哥', stack: STARTING_STACK, isHero: false, isAI: true, cards: [], bet: 0, totalBet: 0, folded: false, allIn: false, acted: false, seat: 'bottom-left', personality: 'tight', avatar: 'chen', cardsOpen: false },
      { id: 2, name: '小美', stack: STARTING_STACK, isHero: false, isAI: true, cards: [], bet: 0, totalBet: 0, folded: false, allIn: false, acted: false, seat: 'left', personality: 'maniac', avatar: 'mei', cardsOpen: false },
      { id: 3, name: '老周', stack: STARTING_STACK, isHero: false, isAI: true, cards: [], bet: 0, totalBet: 0, folded: false, allIn: false, acted: false, seat: 'top-left', personality: 'balanced', avatar: 'zhou', cardsOpen: false },
      { id: 4, name: '林姐', stack: STARTING_STACK, isHero: false, isAI: true, cards: [], bet: 0, totalBet: 0, folded: false, allIn: false, acted: false, seat: 'top-right', personality: 'tight', avatar: 'lin', cardsOpen: false },
      { id: 5, name: '阿凯', stack: STARTING_STACK, isHero: false, isAI: true, cards: [], bet: 0, totalBet: 0, folded: false, allIn: false, acted: false, seat: 'right', personality: 'aggressive', avatar: 'kai', cardsOpen: false },
    ];
    this.handNumber = 0;
    this.button = 0;
    this.phase = 'idle';
    this.deck = [];
    this.community = [];
    this.pot = 0;
    this.currentBet = 0;
    this.minRaise = BIG_BLIND;
    this.currentPlayer = null;
    this.lastAction = null;
    this.winners = [];
    this.handResults = [];
    this.message = '准备开始新一局';
    this.showdownReveal = false;
    this.allInReveal = false;
    this.actionLog = [];
    this.fillAi = true;
  }

  setFillAi(v) {
    this.fillAi = !!v;
  }

  pushLog(playerName, type, text) {
    this.actionLog.push({ t: Date.now(), name: playerName, type, text });
    if (this.actionLog.length > 60) this.actionLog = this.actionLog.slice(-60);
  }

  /** Rebind seats for multiplayer (humans + empty; AI filled at startHand). */
  setPlayers(descriptors, heroSeat = 0) {
    const SEAT_KEYS = ['bottom-right', 'bottom-left', 'left', 'top-left', 'top-right', 'right'];
    this.heroSeat = heroSeat;
    this.players = descriptors.map((d, i) => ({
      id: i,
      name: d.name || '空位',
      stack: d.empty ? 0 : STARTING_STACK,
      isHero: i === heroSeat,
      isAI: !!d.isAI,
      isEmpty: !!d.empty,
      cards: [],
      cardsOpen: false,
      bet: 0,
      totalBet: 0,
      folded: !!d.empty,
      allIn: false,
      acted: false,
      seat: SEAT_KEYS[i] || `seat-${i}`,
      personality: d.personality || null,
      avatar: d.avatar || null,
      isHuman: !d.isAI && !d.empty,
    }));
    this.handNumber = 0;
    this.button = 0;
    this.phase = 'idle';
    this.community = [];
    this.pot = 0;
    this.currentPlayer = null;
    this.winners = [];
    this.showdownReveal = false;
    this.allInReveal = false;
    this.message = '等待入座 · 开局时空位会自动补 AI';
    this.actionDeadline = null;
    this.actionTimeoutMs = null;
    this._actionTimer = null;
  }

  /** Replace remaining empty seats with AI before dealing. */
  fillEmptyWithAi() {
    const names = ['阿凯', '林姐', '老周', '小美', '陈哥', '小李'];
    const avatars = ['kai', 'lin', 'zhou', 'mei', 'chen', 'hero'];
    const personas = ['aggressive', 'tight', 'balanced', 'maniac', 'tight', 'balanced'];
    let n = 0;
    for (const p of this.players) {
      if (!p.isEmpty) continue;
      const i = n++;
      p.name = names[i % names.length];
      p.avatar = avatars[i % avatars.length];
      p.personality = personas[i % personas.length];
      p.isAI = true;
      p.isEmpty = false;
      p.stack = STARTING_STACK;
      p.folded = false;
      p.cards = [];
      p.bet = 0;
      p.totalBet = 0;
      p.allIn = false;
      p.acted = false;
      p.lastAction = null;
      p.handName = null;
    }
  }

  clearActionClock() {
    if (this._actionTimer) {
      clearTimeout(this._actionTimer);
      this._actionTimer = null;
    }
    if (this._streetTimer) {
      clearTimeout(this._streetTimer);
      this._streetTimer = null;
    }
    if (this._bettingTimer) {
      clearTimeout(this._bettingTimer);
      this._bettingTimer = null;
    }
    this.actionDeadline = null;
    this.actionTimeoutMs = null;
  }

  /** 30s auto check/fold for humans (hero or remote) */
  /** Variable AI think time — personality + street + pressure */
  aiThinkMs(player, ctx = {}) {
    const persona = (player.personality || 'balanced');
    const base = {
      tight: 1600,
      balanced: 1300,
      aggressive: 1100,
      maniac: 900,
    }[persona] || 1300;

    // Bigger pot / more to call → longer think
    const pot = ctx.pot || 0;
    const toCall = ctx.toCall || 0;
    const pressure = Math.min(900, (pot / Math.max(BIG_BLIND, 1)) * 12 + (toCall / Math.max(BIG_BLIND, 1)) * 25);

    // Street depth: later streets slightly longer
    const streetBonus = this.phase === 'preflop' ? 0 : this.phase === 'flop' ? 150 : 300;

    // Per-seat bias so the same player isn't always the same length
    const seatBias = ((player.id * 97) % 400) - 200;

    const jitter = Math.random() * 500 - 150;
    return Math.max(500, Math.round(base + pressure + streetBonus + seatBias + jitter));
  }

  /** Variable AI thinking countdown for the table */
  armActionClock(player, opts = {}) {
    this.clearActionClock();
    if (!player) return;
    const isAi = !!player.isAI;
    const timeout = opts.timeoutMs || (isAi ? AI_THINK_MIN + AI_THINK_VAR : ACTION_TIMEOUT_MS);
    this.actionDeadline = Date.now() + timeout;
    this.actionTimeoutMs = timeout;
    // Auto check/fold only for human seats
    if (isAi) {
      this._actionTimer = setTimeout(() => {
        // AI already acts via runBettingRound sleep; deadline is display-only
        this.actionDeadline = null;
        this.actionTimeoutMs = null;
        this.emit();
      }, timeout + 80);
      return;
    }
    this._actionTimer = setTimeout(() => {
      if (this.currentPlayer !== player.id) return;
      if (player.folded || player.allIn) return;
      const toCall = this.currentBet - player.bet;
      const action = toCall <= 0 ? { type: 'check' } : { type: 'fold' };
      this.message = `⏰ ${player.name} 超时，自动${toCall <= 0 ? '过牌' : '弃牌'}！`;
      this.pushLog(player.name, 'fold', `超时自动${toCall <= 0 ? '过牌' : '弃牌'}`);
      this.applyAction(player, action);
      if (this.activePlayers().length === 1) {
        this.emit();
        this.finishHand();
        return;
      }
      // Same completion rules as actHero — never leave hero stuck on a dead check
      if (this.isBettingComplete()) {
        this.finishBettingRound();
        return;
      }
      let next = this.nextToAct(player.id);
      if (next == null || next === player.id) {
        if (this.isBettingComplete() || this.playersCanAct().length <= 1) {
          this.finishBettingRound();
          return;
        }
        next = this.nextToAct(player.id);
      }
      this.currentPlayer = next;
      this.emit();
      setTimeout(() => {
        this.runBettingRound();
      }, 80);
    }, timeout + 80);
  }

  get bigBlind() {
    return BIG_BLIND;
  }

  hero() {
    return this.players[this.heroSeat] || this.players[0];
  }

  isHeroTurn() {
    const h = this.hero();
    return this.phase !== 'idle' &&
      this.phase !== 'showdown' &&
      this.phase !== 'handover' &&
      this.currentPlayer === this.heroSeat &&
      !h.folded &&
      !h.allIn &&
      h.stack > 0;
  }

  activePlayers() {
    return this.players.filter((p) => !p.folded);
  }

  playersCanAct() {
    return this.players.filter((p) => !p.folded && !p.allIn && p.stack > 0);
  }

  emit() {
    this.onUpdate(this.snapshot(this.heroSeat));
  }

  snapshot(viewerSeat = this.heroSeat) {
    const viewer = this.players[viewerSeat] || this.players[0];
    const heroTurn =
      this.phase !== 'idle' &&
      this.phase !== 'showdown' &&
      this.phase !== 'handover' &&
      this.currentPlayer === viewerSeat &&
      !viewer.folded &&
      !viewer.allIn &&
      viewer.stack > 0;

    return {
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        stack: p.stack,
        isHero: p.id === viewerSeat,
        isAI: !!p.isAI,
        // Opened cards: always show; folded never; hero always
        cards: p.id === viewerSeat
          ? p.cards
          : p.folded
            ? []
            : (p.cardsOpen || this.phase === 'showdown' || this.showdownReveal || this.allInReveal)
              ? p.cards
              : p.cards.map(() => ({ hidden: true })),
        cardsOpen: !!p.cardsOpen,
        bet: p.bet,
        totalBet: p.totalBet,
        folded: p.folded,
        allIn: p.allIn,
        isButton: p.id === this.button,
        isCurrent: p.id === this.currentPlayer,
        isThinking: !!p.isThinking,
        isEmpty: !!p.isEmpty,
        seat: p.seat,
        avatar: p.avatar || null,
        lastAction: p.lastAction || null,
        handName: p.handName || null,
      })),
      community: this.community,
      pot: this.pot,
      phase: this.phase,
      message: this.message,
      handNumber: this.handNumber,
      smallBlind: SMALL_BLIND,
      bigBlind: BIG_BLIND,
      currentPlayer: this.currentPlayer,
      heroTurn,
      actionDeadline: this.actionDeadline,
      actionTimeoutMs: this.actionTimeoutMs || ACTION_TIMEOUT_MS,
      actionTimeLeft: this.actionDeadline
        ? Math.max(0, this.actionDeadline - Date.now())
        : 0,
      lastAction: this.lastAction,
      winners: this.winners,
      actionLog: this.actionLog.slice(),
      showdownReveal: this.showdownReveal || this.phase === 'showdown',
      canCheck: heroTurn && viewer.bet === this.currentBet,
      toCall: heroTurn ? Math.max(0, this.currentBet - viewer.bet) : 0,
      minRaiseTo: heroTurn
        ? Math.min(viewer.stack + viewer.bet, this.currentBet + this.minRaise)
        : 0,
      maxRaiseTo: heroTurn ? viewer.stack + viewer.bet : 0,
      heroStack: viewer.stack,
      bigBlind: BIG_BLIND,
      viewerSeat,
    };
  }

  async startHand() {
    if (this.fillAi) {
      this.fillEmptyWithAi();
    } else {
      // Ensure empty seats stay out of the hand
      for (const p of this.players) {
        if (p.isEmpty) {
          p.stack = 0;
          p.folded = true;
        }
      }
    }
    this.actionLog = [];
    const withChips = this.players.filter((p) => p.stack > 0);
    const humansReady = this.players.filter((p) => !p.isEmpty && !p.isAI && p.stack > 0).length;
    if (withChips.length < 2) {
      if (!this.fillAi) {
        this.phase = 'idle';
        this.message = '玩家不足 2 人，请开启 AI 补齐或等人加入';
        this.emit();
        return;
      }
      // Too few players — rebuy everyone
      for (const p of this.players) p.stack = STARTING_STACK;
      this.handNumber = 0;
      this.button = 0;
      this.message = '可玩人数不足，筹码已重置';
    }

    // Move button to next seated player
    do {
      this.button = (this.button + 1) % this.players.length;
    } while (this.players[this.button].stack <= 0);

    this.handNumber += 1;
    this.community = [];
    this.pot = 0;
    this.currentBet = 0;
    this.minRaise = BIG_BLIND;
    this.winners = [];
    this.handResults = [];
    this.showdownReveal = false;
    this.allInReveal = false;
    this.phase = 'preflop';
    this.deck = shuffle(createDeck());

    for (const p of this.players) {
      p.cards = [];
      p.cardsOpen = false;
      p.bet = 0;
      p.totalBet = 0;
      p.folded = p.stack <= 0;
      p.allIn = false;
      p.acted = false;
      p.lastAction = null;
      p.handName = null;
      p.isThinking = false;
    }

    // Seated order clockwise from button — busts are excluded once
    const seated = [];
    let cursor = this.button;
    for (let n = 0; n < this.players.length; n++) {
      cursor = (cursor + 1) % this.players.length;
      if (this.players[cursor].stack > 0) {
        seated.push(cursor);
      }
    }
    if (seated.length < 2) {
      this.phase = 'idle';
      this.message = '可玩人数不足，请重置筹码';
      this.emit();
      return;
    }

    // Blinds: first two seated after button
    const sbIndex = seated[0];
    const bbIndex = seated[1];
    this.postBlind(this.players[sbIndex], SMALL_BLIND, '小盲');
    this.postBlind(this.players[bbIndex], BIG_BLIND, '大盲');
    this.currentBet = Math.max(SMALL_BLIND, BIG_BLIND, this.players[sbIndex].bet, this.players[bbIndex].bet);
    this.minRaise = BIG_BLIND;

    // Deal 2 cards to each seated player — slow, elegant cascade
    for (let round = 0; round < 2; round++) {
      for (const seat of seated) {
        this.players[seat].cards.push(this.deck.pop());
        this.emit();
        await this.sleep(95);
      }
      await this.sleep(80);
    }

    this.message = `第 ${this.handNumber} 局 · ${this.players[sbIndex].name} 小盲 ${SMALL_BLIND / BIG_BLIND}bb / ${this.players[bbIndex].name} 大盲 ${BIG_BLIND / BIG_BLIND}bb`;
    this.emit();
    await this.sleep(400);

    // Preflop action starts after BB
    this.currentPlayer = this.nextOccupied(bbIndex);
    this.beginBettingRound();
    this.emit();
    await this.runBettingRound();
  }

  beginBettingRound() {
    for (const p of this.players) {
      if (!p.folded && !p.allIn) p.acted = false;
    }
  }

  postBlind(player, amount, label) {
    const post = Math.min(amount, player.stack);
    player.stack -= post;
    player.bet += post;
    player.totalBet += post;
    player.lastAction = label;
    if (player.stack === 0) player.allIn = true;
    this.pot += post;
  }

  nextOccupied(from) {
    for (let n = 1; n <= this.players.length; n++) {
      const i = (from + n) % this.players.length;
      if (this.players[i].stack > 0) return i;
    }
    return (from + 1) % this.players.length;
  }

  nextToAct(from) {
    for (let n = 1; n <= this.players.length; n++) {
      const i = (from + n) % this.players.length;
      const p = this.players[i];
      if (!p.folded && !p.allIn && p.stack > 0) return i;
    }
    return null;
  }

  sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async runBettingRound() {
    // NOTE: no re-entrancy lock here — advanceStreet() awaits this method
    // nested inside an outer runBettingRound; a lock would strand the new street.
    await this.runBettingRoundInner();
  }

  async runBettingRoundInner() {
    const actors = this.playersCanAct();
    if (actors.length === 0) {
      await this.advanceStreet();
      return;
    }

    let safety = 0;
    while (safety++ < 200) {
      const canAct = this.playersCanAct();
      if (canAct.length <= 1 && this.activePlayers().length <= 1) break;

      // Check if betting round complete
      if (this.isBettingComplete()) break;

      if (this.currentPlayer == null) {
        this.currentPlayer = this.nextToAct(this.button);
        if (this.currentPlayer == null) break;
      }

      const player = this.players[this.currentPlayer];
      if (player.folded || player.allIn || player.stack === 0) {
        this.currentPlayer = this.nextToAct(this.currentPlayer);
        continue;
      }

      this.emit();

      // Local hero or remote human — wait for their action
      if (!player.isAI) {
        // If the street can already end, do not block forever on a dead check
        if (this.isBettingComplete()) break;
        this.armActionClock(player);
        this.emit();
        return;
      }

      // AI turn — thinking countdown for the table
      player.isThinking = true;
      const toCallEarly = this.currentBet - player.bet;
      const thinkMs = this.aiThinkMs(player, { pot: this.pot, toCall: toCallEarly });
      this.armActionClock(player, { timeoutMs: thinkMs });
      this.emit();
      await this.sleep(thinkMs);
      player.isThinking = false;
      this.actionDeadline = null;
      this.actionTimeoutMs = null;
      if (this._actionTimer) {
        clearTimeout(this._actionTimer);
        this._actionTimer = null;
      }
      const toCall = this.currentBet - player.bet;
      const action = decideAiAction(player.cards, {
        toCall,
        minRaise: this.currentBet + this.minRaise,
        pot: this.pot,
        stack: player.stack,
        community: this.community,
        betThisStreet: player.bet,
        streetBet: player.bet,
        currentBet: this.currentBet,
        bigBlind: BIG_BLIND,
      }, player.personality || PERSONALITIES[player.id % PERSONALITIES.length]);

      this.applyAction(player, action);
      this.emit();

      if (this.activePlayers().length === 1) {
        await this.finishHand();
        return;
      }

      this.currentPlayer = this.nextToAct(this.currentPlayer);
      // If we wrapped and everyone acted, next check will break
      if (this.currentPlayer == null) break;
    }

    if (this.phase === 'idle' || this.phase === 'showdown' || this.phase === 'handover') return;
    await this.advanceStreet();
  }

  isBettingComplete() {
    const canAct = this.playersCanAct();
    if (canAct.length === 0) return true;
    if (canAct.length === 1 && this.activePlayers().length === 1) return true;

    // Everyone who can act has acted, and all bets equal (or all-in)
    for (const p of canAct) {
      if (!p.acted) return false;
      if (p.bet !== this.currentBet) return false;
    }
    return true;
  }

  applyAction(player, action) {
    if (action.type === 'fold') {
      player.folded = true;
      player.acted = true;
      player.lastAction = '弃牌';
      this.lastAction = { player: player.name, type: 'fold' };
      this.pushLog(player.name, 'fold', '弃牌 Fold');
      return;
    }

    if (action.type === 'check') {
      player.acted = true;
      player.lastAction = '过牌';
      this.lastAction = { player: player.name, type: 'check' };
      this.pushLog(player.name, 'check', '过牌 Check');
      if (player.isHero) {
        try {
          playCheck();
        } catch {
          /* audio must never block the action */
        }
      }
      return;
    }

    if (action.type === 'call') {
      const need = this.currentBet - player.bet;
      const pay = Math.min(need, player.stack);
      player.stack -= pay;
      player.bet += pay;
      player.totalBet += pay;
      this.pot += pay;
      if (player.stack === 0) {
        player.allIn = true;
        player.cardsOpen = true;
      }
      player.acted = true;
      player.lastAction = pay === 0 ? '过牌' : `跟注 ${pay}`;
      this.lastAction = { player: player.name, type: 'call', amount: pay };
      if (pay === 0) this.pushLog(player.name, 'check', '过牌 Check');
      else this.pushLog(player.name, 'call', `跟注 Call ${pay} (${(pay / BIG_BLIND).toFixed(1)}bb)`);
      if (pay === 0) {
        try {
          playCheck();
        } catch {
          /* ignore */
        }
      } else {
        try {
          playChips(0.7);
        } catch {
          /* ignore */
        }
      }
      return;
    }

    if (action.type === 'raise' || action.type === 'allin') {
      const maxTo = player.bet + player.stack;
      const minLegal = Math.max(this.currentBet + this.minRaise, this.currentBet + CHIP_UNIT);
      let target;

      if (action.type === 'allin') {
        target = maxTo;
      } else {
        // Snap raise-to to 10; only exact-stack all-in may be off-unit
        let raw = Math.max(action.amount, minLegal);
        target = Math.round(raw / CHIP_UNIT) * CHIP_UNIT;
        if (target < minLegal) {
          target = Math.ceil(minLegal / CHIP_UNIT) * CHIP_UNIT;
        }
        if (target >= maxTo) {
          target = maxTo;
          action = { type: 'allin', amount: player.stack };
        }
      }

      const pay = target - player.bet;
      if (pay <= 0) {
        this.applyAction(player, { type: 'call' });
        return;
      }

      const raiseBy = target - this.currentBet;
      player.stack -= pay;
      player.bet = target;
      player.totalBet += pay;
      this.pot += pay;
      if (player.stack === 0) {
        player.allIn = true;
        player.cardsOpen = true;
      }

      if (raiseBy >= this.minRaise || player.allIn) {
        this.minRaise = Math.max(this.minRaise, raiseBy);
        this.currentBet = target;
        for (const p of this.players) {
          if (p.id !== player.id && !p.folded && !p.allIn) p.acted = false;
        }
      } else if (target > this.currentBet) {
        this.currentBet = target;
      }

      player.acted = true;
      player.lastAction = player.allIn ? `全下 ${target}` : `加注到 ${target}`;
      this.lastAction = { player: player.name, type: 'raise', amount: target };
      if (player.allIn) {
        this.openAllInPlayerCards(player);
        this.pushLog(player.name, 'allin', `全下 All-in 到 ${target} (${(target / BIG_BLIND).toFixed(1)}bb)`);
      } else {
        this.pushLog(player.name, 'raise', `加注 Raise 到 ${target} (${(target / BIG_BLIND).toFixed(1)}bb)`);
      }
      // Crowd gasp on any all-in; chip sfx only for the local player
      try {
        if (player.allIn) playAllIn();
        else if (player.isHero) playChips(1.2);
      } catch {
        /* ignore */
      }
      return;
    }
  }

  /** True when an all-in is in play and cards should be tabled before more board. */
  shouldRevealAllIn() {
    const standing = this.activePlayers();
    if (standing.length < 2) return false;
    if (!standing.some((p) => p.allIn)) return false;
    // Anyone still has real betting left → reveal all-in hands already, but
    // full runout reveal happens when no one else can act.
    const canContinue = this.playersCanAct();
    return canContinue.length < 2;
  }

  /** Table all-in / remaining contenders' hole cards before dealing board. */
  revealAllInHands() {
    if (this.allInReveal) return false;
    const standing = this.activePlayers();
    if (!standing.length) return false;
    this.allInReveal = true;
    this.showdownReveal = true;
    for (const p of standing) {
      p.cardsOpen = true;
    }
    this.currentPlayer = null;
    const names = standing.map((p) => p.name).join('、');
    this.message = `全下亮牌 · ${names}`;
    this.pushLog('牌桌', 'allin-reveal', `亮牌 ${names}`);
    this.emit();
    return true;
  }

  /** Immediately table the hand of a player who just went all-in. */
  openAllInPlayerCards(player) {
    if (!player || player.cardsOpen) return false;
    player.cardsOpen = true;
    const name = player.name;
    this.message = `${name} 全下 · 亮牌`;
    this.pushLog(player.name, 'allin-reveal', `亮牌 ${player.cards.map((c) => c.rank + c.suit).join(' ')}`);
    return true;
  }

  /** Called when local hero clicks an action button */
  actHero(action) {
    if (!this.isHeroTurn()) {
      console.warn('[poker] actHero ignored, not hero turn', action, this.currentPlayer, this.phase);
      // Force a fresh snapshot so a stale "check" button cannot sit forever
      this.emit();
      return;
    }
    const hero = this.hero();
    this.clearActionClock();
    try {
      this.applyAction(hero, action);
    } catch (e) {
      console.error('[poker] applyAction failed', e);
      this.clearActionClock();
      this.emit();
      return;
    }

    if (this.activePlayers().length === 1) {
      this.emit();
      this.finishHand();
      return;
    }

    // Decide street end / next actor BEFORE the first emit so UI never
    // freezes on a post-call "过牌" button while the engine has moved on.
    if (this.isBettingComplete()) {
      this.finishBettingRound();
      return;
    }

    let next = this.nextToAct(this.heroSeat);
    if (next == null || next === this.heroSeat) {
      if (this.isBettingComplete() || this.playersCanAct().length <= 1) {
        this.finishBettingRound();
        return;
      }
      next = this.nextToAct(this.heroSeat);
    }
    if (next == null) {
      this.finishBettingRound();
      return;
    }

    this.currentPlayer = next;
    this.emit();
    this.scheduleRunBetting(100);
  }

  /**
   * Betting round done: if an all-in runout, table hole cards FIRST,
   * then advance/deal remaining board.
   */
  finishBettingRound() {
    this.currentPlayer = null;
    const revealed = this.shouldRevealAllIn() && this.revealAllInHands();
    if (!revealed) this.emit();
    const run = async () => {
      // Pause so players can see tabled hole cards before the next card
      await this.sleep(revealed ? 1000 : 200);
      try {
        await this.advanceStreet();
      } catch (e) {
        console.error('[poker] advanceStreet failed', e);
        this.phase = 'handover';
        this.currentPlayer = null;
        this.message = '牌局异常，已结束本局';
        this.emit();
      }
    };
    run();
  }

  /** Guard against double-scheduled street advances / betting loops */
  scheduleAdvanceStreet(delayMs) {
    if (this._streetTimer) clearTimeout(this._streetTimer);
    this._bettingTimer && clearTimeout(this._bettingTimer);
    this._bettingTimer = null;
    this._streetTimer = setTimeout(() => {
      this._streetTimer = null;
      this.advanceStreet().catch((e) => {
        console.error('[poker] advanceStreet failed', e);
        this.phase = 'handover';
        this.currentPlayer = null;
        this.message = '牌局异常，已结束本局';
        this.emit();
      });
    }, delayMs);
  }

  scheduleRunBetting(delayMs) {
    if (this._bettingTimer) clearTimeout(this._bettingTimer);
    if (this._streetTimer) {
      clearTimeout(this._streetTimer);
      this._streetTimer = null;
    }
    this._bettingTimer = setTimeout(() => {
      this._bettingTimer = null;
      this.runBettingRound().catch((e) => {
        console.error('[poker] runBettingRound failed', e);
        this.emit();
      });
    }, delayMs);
  }

  /** Host receives a remote human action */
  actRemote(seat, action) {
    if (this.currentPlayer !== seat) return;
    const player = this.players[seat];
    if (!player || player.isAI || player.folded || player.allIn) return;
    this.clearActionClock();
    this.applyAction(player, action);
    this.emit();

    if (this.activePlayers().length === 1) {
      this.finishHand();
      return;
    }

    this.currentPlayer = this.nextToAct(seat);
    if (this.isBettingComplete() || this.currentPlayer == null) {
      this.finishBettingRound();
      return;
    }
    setTimeout(() => {
      this.runBettingRound();
    }, 100);
  }

  async advanceStreet() {
    this.clearActionClock();
    // Collect bets already in pot; reset street bets
    for (const p of this.players) {
      p.bet = 0;
      p.acted = false;
      p.lastAction = p.folded ? p.lastAction : null;
    }
    this.currentBet = 0;
    this.minRaise = BIG_BLIND;

    const stillStanding = this.activePlayers();
    if (stillStanding.length <= 1) {
      await this.finishHand();
      return;
    }

    // All-in runout: show hole cards before dealing remaining community cards
    const canContinue = this.playersCanAct();
    const needRunout = canContinue.length < 2;
    let revealedNow = false;
    if (needRunout && this.shouldRevealAllIn() && !this.allInReveal) {
      revealedNow = this.revealAllInHands();
      if (revealedNow) await this.sleep(1000);
    }

    if (this.phase === 'preflop') {
      this.phase = 'flop';
      this.message = `翻牌 · 底池 ${this.pot}`;
      this.emit();
      await this.sleep(420);
      for (let i = 0; i < 3; i++) {
        this.community.push(this.deck.pop());
        this.emit();
        await this.sleep(180);
      }
      this.pushLog('牌桌', 'flop', `翻牌 Flop ${this.community.slice(0, 3).map((c) => c.rank + c.suit).join(' ')}`);
      await this.sleep(400);
    } else if (this.phase === 'flop') {
      this.phase = 'turn';
      this.message = `转牌 · 底池 ${this.pot}`;
      this.emit();
      await this.sleep(300);
      this.community.push(this.deck.pop());
      this.emit();
      this.pushLog('牌桌', 'turn', `转牌 Turn ${this.community[3].rank}${this.community[3].suit}`);
      await this.sleep(450);
    } else if (this.phase === 'turn') {
      this.phase = 'river';
      this.message = `河牌 · 底池 ${this.pot}`;
      this.emit();
      await this.sleep(300);
      this.community.push(this.deck.pop());
      this.emit();
      this.pushLog('牌桌', 'river', `河牌 River ${this.community[4].rank}${this.community[4].suit}`);
      await this.sleep(450);
    } else if (this.phase === 'river') {
      if (!this.allInReveal && this.shouldRevealAllIn()) {
        this.revealAllInHands();
        await this.sleep(800);
      }
      await this.showdown();
      return;
    }

    // No more betting if fewer than 2 can act — run out remaining board
    if (canContinue.length < 2) {
      if (!this.allInReveal && this.shouldRevealAllIn()) {
        this.revealAllInHands();
        await this.sleep(1000);
      }
      while (this.community.length < 5) {
        const idx = this.community.length;
        this.community.push(this.deck.pop());
        if (idx === 3) this.message = `转牌 · 底池 ${this.pot}`;
        else if (idx === 4) this.message = `河牌 · 底池 ${this.pot}`;
        this.emit();
        await this.sleep(400);
      }
      this.phase = 'river';
      await this.showdown();
      return;
    }

    // First to act postflop: next after button
    this.currentPlayer = this.nextToAct(this.button);
    if (this.currentPlayer == null) {
      await this.advanceStreet();
      return;
    }

    this.beginBettingRound();
    this.emit();
    await this.runBettingRound();
  }

  async showdown() {
    this.phase = 'showdown';
    this.showdownReveal = true;
    this.message = '摊牌';
    this.currentPlayer = null;

    for (const p of this.activePlayers()) {
      const evalResult = evaluateHand([...p.cards, ...this.community]);
      p.handName = evalResult.name;
      p.evalResult = evalResult;
    }

    this.emit();
    await this.sleep(1200);
    await this.finishHand();
  }

  async finishHand() {
    this.clearActionClock();
    this.phase = 'showdown';
    this.showdownReveal = true;
    this.currentPlayer = null;

    const contenders = this.activePlayers();

    if (contenders.length === 1) {
      const winner = contenders[0];
      // Uncalled portion returns - simple: award full pot
      winner.stack += this.pot;
      this.winners = [{ id: winner.id, name: winner.name, amount: this.pot, handName: null }];
      this.message = `${winner.name} 赢得底池 ${this.pot}（其余弃牌）`;
      this.phase = 'handover';
      // Everyone folded — do not reveal hole cards
      this.showdownReveal = false;
      this.emit();
      return;
    }

    // Evaluate all contenders
    for (const p of contenders) {
      p.evalResult = evaluateHand([...p.cards, ...this.community]);
      p.handName = p.evalResult.name;
    }

    // Sort by hand strength
    const ranked = contenders
      .map((p) => ({ p, ev: p.evalResult }))
      .sort((a, b) => compareEval(b.ev, a.ev));

    // Simple pot award (handle ties). Side pots simplified by totalBet.
    this.awardWithSidePots(contenders);

    this.phase = 'handover';
    this.emit();
  }

  awardWithSidePots(contenders) {
    // Build pots from totalBet levels
    const levels = [...new Set(this.players.filter((p) => p.totalBet > 0).map((p) => p.totalBet))].sort((a, b) => a - b);

    if (levels.length === 0) {
      const best = contenders.reduce((a, b) => (compareEval(b.evalResult, a.evalResult) > 0 ? b : a));
      best.stack += this.pot;
      this.winners = [{
        id: best.id,
        name: best.name,
        amount: this.pot,
        handName: best.handName,
        bestCards: best.evalResult?.bestCards || [],
      }];
      this.message = `${best.name} 以 ${best.handName} 赢得 ${this.pot}`;
      return;
    }

    let prev = 0;
    let awarded = 0;
    const winCounts = new Map();

    for (const level of levels) {
      let potAmount = 0;
      for (const p of this.players) {
        const contrib = Math.min(p.totalBet, level) - Math.min(p.totalBet, prev);
        if (contrib > 0) potAmount += contrib;
      }
      prev = level;

      // Eligible contenders who contributed at least `level`
      const eligible = contenders.filter((p) => p.totalBet >= level);
      if (eligible.length === 0 || potAmount <= 0) continue;

      let best = eligible[0];
      for (const p of eligible) {
        if (compareEval(p.evalResult, best.evalResult) > 0) best = p;
      }
      const tied = eligible.filter((p) => compareEval(p.evalResult, best.evalResult) === 0);
      const share = Math.floor(potAmount / tied.length);
      let remainder = potAmount - share * tied.length;

      for (const w of tied) {
        const amt = share + (remainder > 0 ? 1 : 0);
        if (remainder > 0) remainder--;
        w.stack += amt;
        awarded += amt;
        winCounts.set(w.id, (winCounts.get(w.id) || 0) + amt);
      }
    }

    // Any leftover chips (shouldn't happen often)
    const leftover = this.pot - awarded;
    if (leftover > 0 && contenders.length > 0) {
      const best = contenders.reduce((a, b) => (compareEval(b.evalResult, a.evalResult) > 0 ? b : a));
      best.stack += leftover;
      winCounts.set(best.id, (winCounts.get(best.id) || 0) + leftover);
    }

    this.winners = [...winCounts.entries()].map(([id, amount]) => {
      const p = this.players.find((x) => x.id === id);
      return {
        id,
        name: p.name,
        amount,
        handName: p.handName,
        bestCards: p.evalResult?.bestCards || [],
      };
    });

    const main = this.winners.slice().sort((a, b) => b.amount - a.amount)[0];
    if (main) {
      this.message = `${main.name} 以 ${main.handName || '大牌'} 赢得 ${main.amount}`;
    }
  }

  resetTournament() {
    this.clearActionClock();
    for (const p of this.players) {
      p.stack = STARTING_STACK;
      p.cards = [];
      p.bet = 0;
      p.totalBet = 0;
      p.folded = false;
      p.allIn = false;
      p.acted = false;
      p.lastAction = null;
      p.handName = null;
    }
    this.handNumber = 0;
    this.button = 0;
    this.community = [];
    this.pot = 0;
    this.phase = 'idle';
    this.winners = [];
    this.showdownReveal = false;
    this.message = '筹码已重置';
    this.currentPlayer = null;
    this.emit();
  }

  /** Rebuy a busted seat back to starting stack (between hands). */
  rebuySeat(seat) {
    if (this.phase !== 'idle' && this.phase !== 'handover') return false;
    const p = this.players[seat];
    if (!p) return false;
    if (p.stack > 0) return false;
    p.stack = STARTING_STACK;
    p.folded = false;
    p.allIn = false;
    p.lastAction = '补码';
    this.message = `${p.name} 已补码 ${STARTING_STACK}`;
    this.emit();
    return true;
  }

  /** Fold a seat if they disconnect mid-hand. */
  foldSeatIfIdleTurn(seat) {
    const p = this.players[seat];
    if (!p || p.folded || p.allIn) return;
    if (this.phase === 'idle' || this.phase === 'handover' || this.phase === 'showdown') return;
    if (this.currentPlayer === seat) {
      this.clearActionClock();
      this.applyAction(p, { type: 'fold' });
      this.message = `${p.name} 断线，自动弃牌`;
      this.emit();
      if (this.activePlayers().length === 1) {
        this.finishHand();
        return;
      }
      this.currentPlayer = this.nextToAct(seat);
      setTimeout(() => this.runBettingRound(), 80);
    } else {
      p.folded = true;
      p.lastAction = '断线弃牌';
      this.emit();
    }
  }
}
