/**
 * 澳门娱乐场 21 点规则引擎 — 纯逻辑，无 DOM，可在 Node 中直接测试。
 *
 * 采用的澳门主桌规则：
 *  · 6 副牌，洗牌后约 75% 处切牌，切过即在下一局重洗
 *  · 庄家 16 点及以下必顶，17 点及以上停牌（含软 17，S17）
 *  · 起手黑杰克赔 3:2；庄家明牌 A 提供保险（2:1），明牌 10 点暗查黑杰克
 *  · 持黑杰克遇庄家明 A 可「拿赔」（even money，1:1）
 *  · 任意首两张牌可加倍，分牌后仍可加倍（DAS）
 *  · 最多分 3 次共 4 手；A 只分一次，分后各补一张即停
 *  · 不设投降；爆牌立即输；点数相同退注
 */

export const DEFAULTS = {
  decks: 6,
  cutRatio: 0.75,
  minBet: 50,
  maxBet: 5000,
  bank: 1000000,
  startStack: 5000,
  maxHands: 4,
};

const TEN_RANKS = new Set(['T', 'J', 'Q', 'K']);

export function cardValue(rank) {
  if (rank === 'A') return 11;
  if (TEN_RANKS.has(rank)) return 10;
  return Number(rank);
}

/** 点数：total 为最优点数，soft 表示仍有一张 A 按 11 计 */
export function handValue(cards) {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.rank === 'A') aces += 1;
    total += cardValue(c.rank);
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return { total, soft: aces > 0 && total <= 21, bust: total > 21 };
}

/** 起手两张 21 点（分牌后的 21 不算黑杰克） */
function isNatural(cards, split) {
  return !split && cards.length === 2 && handValue(cards).total === 21;
}

function sameRankPair(cards) {
  return cards.length === 2 && cards[0].rank === cards[1].rank;
}

export class Shoe {
  constructor(decks = DEFAULTS.decks, cutRatio = DEFAULTS.cutRatio, rng = Math.random) {
    this.decks = decks;
    this.cutRatio = cutRatio;
    this.rng = rng;
    this.cards = [];
    this.pos = 0;
    this.cutAt = 0;
    this.reshuffles = 0;
    this.build();
  }

  build() {
    const cards = [];
    for (let d = 0; d < this.decks; d++) {
      for (const suit of ['s', 'h', 'd', 'c']) {
        for (const rank of ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A']) {
          cards.push({ suit, rank, id: `${rank}${suit}${d}` });
        }
      }
    }
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      const t = cards[i];
      cards[i] = cards[j];
      cards[j] = t;
    }
    this.cards = cards;
    this.pos = 0;
    this.cutAt = Math.max(1, Math.floor(cards.length * this.cutRatio));
  }

  get remaining() {
    return this.cards.length - this.pos;
  }

  get pastCut() {
    return this.pos >= this.cutAt;
  }

  draw() {
    if (this.pos >= this.cards.length) {
      this.reshuffles += 1;
      this.build();
    }
    return this.cards[this.pos++];
  }
}

function newHand(bet, opts = {}) {
  return {
    cards: [],
    bet,
    doubled: false,
    split: false,
    aceSplit: false,
    done: false,
    bust: false,
    evenMoney: false,
    result: null, // 'win' | 'lose' | 'push' | 'bj' | 'bust' | 'even'
    resultDelta: 0,
    ...opts,
  };
}

function newPlayer(seat, name, opts = {}) {
  return {
    seat,
    name,
    avatar: opts.avatar || null,
    isAI: !!opts.isAI,
    stack: opts.stack ?? DEFAULTS.startStack,
    bet: 0,
    insurance: 0,
    insuranceDone: false,
    hands: [],
    activeHand: 0,
    sittingOut: false,
    lastResult: null,
    lastDelta: 0,
  };
}

export class BlackjackTable {
  constructor(opts = {}) {
    this.cfg = { ...DEFAULTS, ...opts };
    this.rng = opts.rng || Math.random;
    this.shoe = new Shoe(this.cfg.decks, this.cfg.cutRatio, this.rng);
    this.players = new Map(); // seat -> player
    this.phase = 'betting'; // betting | insurance | playing | dealer | settle
    this.handNo = 0;
    this.dealer = { cards: [], holeHidden: true, natural: false };
    this.turnSeat = null;
    this.bank = this.cfg.bank;
    this.log = [];
    this.message = '等待下注';
    this.results = null;
    this.started = false;
  }

  /* ── 座位 ─────────────────────────────────────────────── */

  addPlayer(seat, name, opts = {}) {
    const existing = this.players.get(seat);
    if (existing) {
      existing.name = name || existing.name;
      if (opts.avatar) existing.avatar = opts.avatar;
      if (opts.isAI != null) existing.isAI = !!opts.isAI;
      return existing;
    }
    const p = newPlayer(seat, name, opts);
    this.players.set(seat, p);
    return p;
  }

  removePlayer(seat) {
    const p = this.players.get(seat);
    if (!p) return;
    // 结算后筹码已进栈，只有未结算阶段才退回桌上的注码
    if (this.phase !== 'settle') this.refund(p);
    this.players.delete(seat);
    if (this.turnSeat === seat) this.advanceTurn();
    if (!this.anyBet() && this.phase !== 'settle') this.resetToBetting();
  }

  /** 座位按 seat 升序：seat 0 是庄家/房主，只发牌不参玩 */
  seated() {
    return [...this.players.values()].sort((a, b) => a.seat - b.seat);
  }

  refund(p) {
    const handTotal = p.hands.length
      ? p.hands.reduce((sum, h) => sum + h.bet, 0)
      : p.bet;
    p.stack += handTotal + p.insurance;
    p.bet = 0;
    p.insurance = 0;
    p.hands = [];
  }

  anyBet() {
    return this.seated().some((p) => p.bet > 0);
  }

  rebuy(seat) {
    const p = this.players.get(seat);
    if (!p) return { ok: false, message: '座位不存在' };
    if (this.phase !== 'betting' && this.phase !== 'settle') {
      return { ok: false, message: '本局进行中，稍后才能补码' };
    }
    if (p.stack > 0) return { ok: false, message: '筹码未输光，无需补码' };
    p.stack = this.cfg.startStack;
    this.pushLog(`${p.name} 补码 ${this.cfg.startStack}`, 'info');
    return { ok: true };
  }

  /* ── 下注 ─────────────────────────────────────────────── */

  setBet(seat, amount) {
    if (this.phase !== 'betting') return { ok: false, message: '已开局，不能改注' };
    const p = this.players.get(seat);
    if (!p) return { ok: false, message: '座位不存在' };
    const want = Math.floor(Number(amount) || 0);
    if (want <= 0) {
      p.stack += p.bet;
      p.bet = 0;
      return { ok: true };
    }
    if (want < this.cfg.minBet) return { ok: false, message: `最低下注 ${this.cfg.minBet}` };
    const cap = Math.min(this.cfg.maxBet, p.stack);
    if (want > cap) return { ok: false, message: `最多可下 ${cap}` };
    p.stack -= want - p.bet;
    p.bet = want;
    return { ok: true };
  }

  clearBet(seat) {
    return this.setBet(seat, 0);
  }

  /* ── 发牌 ─────────────────────────────────────────────── */

  deal() {
    if (this.phase !== 'betting') return { ok: false, message: '本局已在进行' };
    const bettors = this.seated().filter((p) => p.bet > 0);
    if (!bettors.length) return { ok: false, message: '至少要有一位玩家下注' };

    this.handNo += 1;
    this.started = true;
    this.results = null;
    this.dealer = { cards: [], holeHidden: true, natural: false };

    for (const p of bettors) {
      p.hands = [newHand(p.bet)];
      p.activeHand = 0;
      p.insurance = 0;
      p.insuranceDone = false;
      p.sittingOut = false;
      p.lastResult = null;
      p.lastDelta = 0;
    }
    for (const p of this.seated()) {
      if (p.bet <= 0) {
        p.sittingOut = true;
        p.hands = [];
      }
    }

    // 两轮发牌：玩家 → 庄家明牌 → 玩家 → 庄家暗牌
    for (const p of bettors) p.hands[0].cards.push(this.shoe.draw());
    this.dealer.cards.push(this.shoe.draw());
    for (const p of bettors) p.hands[0].cards.push(this.shoe.draw());
    this.dealer.cards.push(this.shoe.draw());

    for (const p of bettors) {
      if (isNatural(p.hands[0].cards, false)) p.hands[0].done = true;
    }
    this.dealer.natural = isNatural(this.dealer.cards, false);

    const up = this.dealer.cards[0];
    this.pushLog(`第 ${this.handNo} 局 · 庄家明牌 ${up.rank}`, 'deal');

    if (up.rank === 'A') {
      this.phase = 'insurance';
      this.message = '庄家明牌 A — 请选择是否买保险';
      this.turnSeat = null;
      return { ok: true, phase: 'insurance' };
    }

    if (up.rank === 'A' || TEN_RANKS.has(up.rank)) {
      // 暗查：庄家是否黑杰克
      if (this.dealer.natural) {
        this.phase = 'settle';
        this.dealer.holeHidden = false;
        this.message = '庄家黑杰克';
        this.settle();
        return { ok: true, phase: 'settle', dealerBlackjack: true };
      }
    }

    this.beginPlay();
    return { ok: true, phase: this.phase };
  }

  /* ── 保险 / 拿赔 ──────────────────────────────────────── */

  insuranceEligible(seat) {
    if (this.phase !== 'insurance') return false;
    const p = this.players.get(seat);
    return !!p && p.bet > 0 && !p.insuranceDone;
  }

  insuranceAmount(seat) {
    const p = this.players.get(seat);
    if (!p) return 0;
    return Math.floor(p.bet / 2);
  }

  /** take=true 买保险；持黑杰克时 take=true 表示拿赔 */
  decideInsurance(seat, take) {
    if (this.phase !== 'insurance') return { ok: false, message: '当前不是保险阶段' };
    const p = this.players.get(seat);
    if (!p) return { ok: false, message: '座位不存在' };
    if (p.insuranceDone) return { ok: false, message: '已决定过' };
    if (p.bet <= 0) return { ok: false, message: '本局未下注' };

    const natural = p.hands[0] && isNatural(p.hands[0].cards, false);
    p.insuranceDone = true;

    if (natural && take) {
      // 拿赔：立即 1:1 结清
      const delta = p.bet;
      p.stack += p.bet * 2;
      this.bank -= delta;
      p.hands[0].evenMoney = true;
      p.hands[0].done = true;
      p.hands[0].result = 'even';
      p.hands[0].resultDelta = delta;
      p.lastResult = '拿赔';
      p.lastDelta = delta;
      this.pushLog(`${p.name} 拿赔 +${delta}`, 'win');
      return { ok: true, evenMoney: true };
    }

    if (take) {
      const cost = this.insuranceAmount(seat);
      if (cost <= 0 || cost > p.stack) {
        p.insuranceDone = false;
        return { ok: false, message: '筹码不足，买不了保险' };
      }
      p.stack -= cost;
      p.insurance = cost;
      this.pushLog(`${p.name} 买保险 ${cost}`, 'info');
    } else {
      p.insurance = 0;
    }
    return { ok: true };
  }

  allInsuranceDecided() {
    return this.seated().every((p) => p.bet <= 0 || p.insuranceDone);
  }

  resolveInsurance() {
    if (this.phase !== 'insurance') return { ok: false };
    if (this.dealer.natural) {
      this.dealer.holeHidden = false;
      this.phase = 'settle';
      this.message = '庄家黑杰克';
      this.settle();
      return { ok: true, dealerBlackjack: true };
    }
    for (const p of this.seated()) {
      if (p.insurance > 0) {
        this.bank += p.insurance;
        this.pushLog(`${p.name} 保险输 ${p.insurance}`, 'lose');
      }
    }
    this.beginPlay();
    return { ok: true, phase: this.phase };
  }

  beginPlay() {
    this.phase = 'playing';
    this.message = '';
    const first = this.seated().find((p) => p.bet > 0 && this.hasLiveHand(p));
    this.turnSeat = first ? first.seat : null;
    if (!this.turnSeat && this.turnSeat !== 0) {
      // 所有人都爆牌或已结清 → 直接庄家环节
      this.phase = 'dealer';
      this.message = '庄家开牌';
    } else {
      const p = this.players.get(this.turnSeat);
      this.message = `轮到 ${p.name}`;
    }
    return this.phase;
  }

  hasLiveHand(p) {
    return p.hands.some((h) => !h.done && !h.bust);
  }

  /* ── 玩家行动 ─────────────────────────────────────────── */

  currentHand(seat) {
    const p = this.players.get(seat);
    if (!p) return null;
    return p.hands[p.activeHand] || null;
  }

  canDouble(seat) {
    const p = this.players.get(seat);
    const h = this.currentHand(seat);
    if (!p || !h || this.phase !== 'playing' || this.turnSeat !== seat) return false;
    return h.cards.length === 2 && !h.done && p.stack >= h.bet;
  }

  canSplit(seat) {
    const p = this.players.get(seat);
    const h = this.currentHand(seat);
    if (!p || !h || this.phase !== 'playing' || this.turnSeat !== seat) return false;
    if (h.cards.length !== 2 || h.done) return false;
    if (p.hands.length >= this.cfg.maxHands) return false;
    if (p.stack < h.bet) return false;
    if (!sameRankPair(h.cards)) return false;
    if (h.cards[0].rank === 'A' && p.hands.some((x) => x.aceSplit)) return false;
    return true;
  }

  act(seat, kind) {
    if (this.phase !== 'playing') return { ok: false, message: '当前不能操作' };
    if (this.turnSeat !== seat) return { ok: false, message: '还没轮到你' };
    const p = this.players.get(seat);
    if (!p) return { ok: false, message: '座位不存在' };
    const h = this.currentHand(seat);
    if (!h || h.done) return { ok: false, message: '没有可操作的手牌' };

    if (kind === 'hit') {
      const card = this.shoe.draw();
      h.cards.push(card);
      const v = handValue(h.cards);
      if (v.bust) {
        h.bust = true;
        h.done = true;
        h.result = 'bust';
        this.pushLog(`${p.name} 爆牌 ${v.total}`, 'lose');
        this.advanceTurn();
        return { ok: true, card, bust: true, total: v.total };
      }
      if (v.total === 21) {
        h.done = true;
        this.pushLog(`${p.name} 21 点`, 'info');
        this.advanceTurn();
        return { ok: true, card, total: 21, done: true };
      }
      this.message = `${p.name} ${v.total} 点，继续`;
      return { ok: true, card, total: v.total };
    }

    if (kind === 'stand') {
      h.done = true;
      const v = handValue(h.cards);
      this.pushLog(`${p.name} 停牌 ${v.total}`, 'info');
      this.advanceTurn();
      return { ok: true, stand: true, total: v.total };
    }

    if (kind === 'double') {
      if (!this.canDouble(seat)) return { ok: false, message: '当前不能加倍' };
      p.stack -= h.bet;
      h.bet += h.bet;
      h.doubled = true;
      const card = this.shoe.draw();
      h.cards.push(card);
      const v = handValue(h.cards);
      h.done = true;
      if (v.bust) {
        h.bust = true;
        h.result = 'bust';
        this.pushLog(`${p.name} 加倍爆牌 ${v.total}`, 'lose');
      } else {
        this.pushLog(`${p.name} 加倍 → ${v.total}`, 'info');
      }
      this.advanceTurn();
      return { ok: true, card, doubled: true, total: v.total, bust: v.bust };
    }

    if (kind === 'split') {
      if (!this.canSplit(seat)) return { ok: false, message: '当前不能分牌' };
      const bet = h.bet;
      p.stack -= bet;
      const [c1, c2] = h.cards;
      h.cards = [c1];
      h.split = true;
      const second = newHand(bet, { split: true, aceSplit: c1.rank === 'A' });
      second.cards = [c2];
      p.hands.splice(p.activeHand + 1, 0, second);

      const firstCard = this.shoe.draw();
      h.cards.push(firstCard);
      const secondCard = this.shoe.draw();
      second.cards.push(secondCard);

      if (c1.rank === 'A') {
        // A 只分一次：各补一张即停
        h.done = true;
        second.done = true;
        this.pushLog(`${p.name} 分 A`, 'info');
        this.advanceTurn();
        return { ok: true, split: true, cards: [firstCard, secondCard], ace: true };
      }

      if (handValue(h.cards).total === 21) h.done = true;
      if (handValue(second.cards).total === 21) second.done = true;
      this.pushLog(`${p.name} 分牌`, 'info');
      this.advanceTurn();
      return { ok: true, split: true, cards: [firstCard, secondCard] };
    }

    return { ok: false, message: '未知操作' };
  }

  /** 当前玩家打完后找下一个未完成的座位 */
  advanceTurn() {
    const order = this.seated().filter((p) => p.bet > 0);
    const current = this.turnSeat;
    const startIdx = order.findIndex((p) => p.seat === current);
    const from = startIdx < 0 ? -1 : startIdx;

    // 先看同一玩家是否还有未完成的手牌
    if (from >= 0) {
      const me = order[from];
      const idx = me.hands.findIndex((h) => !h.done && !h.bust);
      if (idx >= 0) {
        me.activeHand = idx;
        this.message = `${me.name} 第 ${idx + 1} 手`;
        return this.turnSeat;
      }
    }

    for (let i = from + 1; i < order.length; i++) {
      const p = order[i];
      const idx = p.hands.findIndex((h) => !h.done && !h.bust);
      if (idx >= 0) {
        p.activeHand = idx;
        this.turnSeat = p.seat;
        this.message = `轮到 ${p.name}`;
        return this.turnSeat;
      }
    }
    for (let i = 0; i <= from; i++) {
      const p = order[i];
      const idx = p.hands.findIndex((h) => !h.done && !h.bust);
      if (idx >= 0) {
        p.activeHand = idx;
        this.turnSeat = p.seat;
        this.message = `轮到 ${p.name}`;
        return this.turnSeat;
      }
    }

    this.turnSeat = null;
    this.phase = 'dealer';
    this.message = '庄家开牌';
    return null;
  }

  playersAllDone() {
    return this.seated()
      .filter((p) => p.bet > 0)
      .every((p) => p.hands.length > 0 && p.hands.every((h) => h.done || h.bust));
  }

  /* ── 庄家 ─────────────────────────────────────────────── */

  /** 庄家每步：先翻暗牌，再按 S17 规则要一张牌；返回动作类型 */
  dealerStep() {
    if (this.phase !== 'dealer') return { type: 'none' };
    if (this.dealer.holeHidden) {
      this.dealer.holeHidden = false;
      const v = handValue(this.dealer.cards);
      this.message = `庄家 ${v.total} 点`;
      this.pushLog(`庄家亮牌 ${v.total}`, 'deal');
      return { type: 'reveal', total: v.total };
    }
    const v = handValue(this.dealer.cards);
    if (v.total >= 17) {
      this.pushLog(`庄家停牌 ${v.total}`, 'info');
      return { type: 'stand', total: v.total };
    }
    const card = this.shoe.draw();
    this.dealer.cards.push(card);
    const nv = handValue(this.dealer.cards);
    this.message = nv.bust ? `庄家爆牌 ${nv.total}` : `庄家 ${nv.total} 点`;
    this.pushLog(`庄家要牌 → ${nv.total}`, nv.bust ? 'lose' : 'deal');
    return { type: 'card', card, total: nv.total, bust: nv.bust };
  }

  dealerFinished() {
    if (this.phase !== 'dealer') return false;
    if (this.dealer.holeHidden) return false;
    return handValue(this.dealer.cards).total >= 17;
  }

  /* ── 结算 ─────────────────────────────────────────────── */

  settle() {
    this.phase = 'settle';
    this.dealer.holeHidden = false;
    const dv = handValue(this.dealer.cards);
    const dealerBJ = this.dealer.natural;
    const summary = [];

    for (const p of this.seated()) {
      if (p.bet <= 0 || !p.hands.length) continue;
      let delta = 0;
      let insuranceDelta = 0;

      for (const h of p.hands) {
        if (h.evenMoney) {
          delta += h.resultDelta;
          continue;
        }
        const hv = handValue(h.cards);
        if (h.bust || hv.bust) {
          h.result = 'bust';
          h.resultDelta = 0;
          this.bank += h.bet;
          delta -= h.bet;
          continue;
        }
        const natural = isNatural(h.cards, h.split);
        if (dealerBJ) {
          if (natural) {
            h.result = 'push';
            h.resultDelta = 0;
            p.stack += h.bet;
          } else {
            h.result = 'lose';
            h.resultDelta = -h.bet;
            this.bank += h.bet;
            delta -= h.bet;
          }
          continue;
        }
        if (natural) {
          const profit = Math.floor(h.bet * 1.5); // 3:2
          h.result = 'bj';
          h.resultDelta = profit;
          p.stack += h.bet + profit;
          this.bank -= profit;
          delta += profit;
          continue;
        }
        if (dv.bust) {
          h.result = 'win';
          h.resultDelta = h.bet;
          p.stack += h.bet * 2;
          this.bank -= h.bet;
          delta += h.bet;
          continue;
        }
        if (hv.total > dv.total) {
          h.result = 'win';
          h.resultDelta = h.bet;
          p.stack += h.bet * 2;
          this.bank -= h.bet;
          delta += h.bet;
        } else if (hv.total < dv.total) {
          h.result = 'lose';
          h.resultDelta = -h.bet;
          this.bank += h.bet;
          delta -= h.bet;
        } else {
          h.result = 'push';
          h.resultDelta = 0;
          p.stack += h.bet;
        }
      }

      if (p.insurance > 0) {
        if (dealerBJ) {
          const gain = p.insurance * 2;
          p.stack += p.insurance * 3;
          this.bank -= gain;
          insuranceDelta = gain;
        } else {
          insuranceDelta = -p.insurance;
        }
      }

      p.lastDelta = delta + insuranceDelta;
      p.lastResult = resultLabel(p, this);
      summary.push({
        seat: p.seat,
        name: p.name,
        delta: p.lastDelta,
        label: p.lastResult,
        hands: p.hands.map((h) => ({
          cards: h.cards.slice(),
          total: handValue(h.cards).total,
          bet: h.bet,
          result: h.result,
          split: h.split,
          doubled: h.doubled,
        })),
      });
      this.pushLog(
        `${p.name} ${p.lastResult}${p.lastDelta > 0 ? ` +${p.lastDelta}` : p.lastDelta < 0 ? ` ${p.lastDelta}` : ''}`,
        p.lastDelta > 0 ? 'win' : p.lastDelta < 0 ? 'lose' : 'push',
      );
    }

    if (dealerBJ) this.pushLog('庄家黑杰克', 'lose');
    else if (dv.bust) this.pushLog(`庄家爆牌 ${dv.total}`, 'win');

    this.results = {
      dealerTotal: dv.total,
      dealerBJ,
      dealerBust: dv.bust,
      lines: summary,
      bank: this.bank,
    };
    this.message = dealerBJ ? '庄家黑杰克' : dv.bust ? `庄家爆牌 ${dv.total}` : `庄家 ${dv.total} 点`;
    this.turnSeat = null;
    if (this.shoe.pastCut) this.shoe.build();
    return this.results;
  }

  /* ── 新一局 ───────────────────────────────────────────── */

  resetToBetting() {
    this.phase = 'betting';
    this.results = null;
    this.turnSeat = null;
    this.dealer = { cards: [], holeHidden: true, natural: false };
    for (const p of this.seated()) {
      p.hands = [];
      p.activeHand = 0;
      p.bet = 0;
      p.insurance = 0;
      p.insuranceDone = false;
      p.sittingOut = false;
      p.lastResult = null;
      p.lastDelta = 0;
    }
    this.message = '等待下注';
  }

  nextRound() {
    if (this.phase !== 'settle') return { ok: false, message: '本局还没结束' };
    this.resetToBetting();
    return { ok: true };
  }

  pushLog(text, kind = 'info') {
    this.log.push({ text, kind, hand: this.handNo, at: Date.now() });
    if (this.log.length > 60) this.log.splice(0, this.log.length - 60);
  }

  /* ── 状态快照（广播给所有端） ─────────────────────────── */

  snapshot(viewSeat = null) {
    const players = this.seated().map((p) => {
      const hands = p.hands.map((h) => {
        const v = handValue(h.cards);
        const shown = h.cards;
        return {
          cards: shown.map((c) => ({ ...c })),
          total: v.total,
          soft: v.soft,
          bust: v.bust || h.bust,
          blackjack: isNatural(h.cards, h.split),
          bet: h.bet,
          doubled: h.doubled,
          split: h.split,
          done: h.done || h.bust,
          result: h.result,
          resultDelta: h.resultDelta,
          evenMoney: h.evenMoney,
        };
      });
      return {
        seat: p.seat,
        name: p.name,
        avatar: p.avatar,
        isAI: p.isAI,
        isHero: viewSeat != null && p.seat === viewSeat,
        stack: p.stack,
        bet: p.bet,
        insurance: p.insurance,
        insuranceDone: p.insuranceDone,
        sittingOut: p.sittingOut || p.bet <= 0,
        hands,
        activeHand: p.activeHand,
        lastResult: p.lastResult,
        lastDelta: p.lastDelta,
        canDouble: this.canDouble(p.seat),
        canSplit: this.canSplit(p.seat),
        acting: this.turnSeat === p.seat && this.phase === 'playing',
        needsInsurance: this.phase === 'insurance' && p.bet > 0 && !p.insuranceDone,
        needsEvenMoney:
          this.phase === 'insurance' &&
          p.bet > 0 &&
          !p.insuranceDone &&
          p.hands[0] != null &&
          isNatural(p.hands[0].cards, false),
      };
    });

    const dealerCards = this.dealer.cards.map((c, i) =>
      this.dealer.holeHidden && i === 1 ? { ...c, hidden: true } : { ...c },
    );
    const visible = this.dealer.cards.filter((_, i) => !(this.dealer.holeHidden && i === 1));
    const dv = handValue(visible);

    return {
      game: 'bj',
      phase: this.phase,
      handNo: this.handNo,
      message: this.message,
      minBet: this.cfg.minBet,
      maxBet: this.cfg.maxBet,
      startStack: this.cfg.startStack,
      bank: this.bank,
      shoe: { remaining: this.shoe.remaining, decks: this.shoe.decks },
      dealer: {
        cards: dealerCards,
        visibleTotal: dv.total,
        hidden: this.dealer.holeHidden,
        natural: this.dealer.natural,
        total: this.dealer.holeHidden ? null : handValue(this.dealer.cards).total,
      },
      players,
      turnSeat: this.turnSeat,
      results: this.results,
      log: this.log.slice(-8),
      canDeal: this.phase === 'betting' && this.anyBet(),
      insurancePending:
        this.phase === 'insurance' && this.seated().some((p) => p.bet > 0 && !p.insuranceDone),
    };
  }
}

function resultLabel(p, table) {
  if (p.lastDelta > 0) {
    const bj = p.hands.some((h) => h.result === 'bj');
    return bj ? '黑杰克 3:2' : '赢';
  }
  if (p.lastDelta < 0) {
    const allBust = p.hands.length > 0 && p.hands.every((h) => h.result === 'bust');
    return allBust ? '爆牌' : '输';
  }
  const even = p.hands.some((h) => h.evenMoney);
  if (even && p.hands.every((h) => h.evenMoney)) return '拿赔';
  return '和局';
}
