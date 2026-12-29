/**
 * 21 点 AI — 6 副牌 / 庄家软 17 停牌 / 分牌后可加倍 的基本策略。
 * 只负责给「AI 玩家」出牌，庄家要牌由引擎按规则执行。
 */

const upValue = (rank) => {
  if (rank === 'A') return 11; // 图表按庄家明 A 最不利处理
  if (rank === 'K' || rank === 'Q' || rank === 'J' || rank === 'T') return 10;
  return Number(rank);
};

function hardDecision(total, up, canDouble) {
  if (total >= 17) return 'stand';
  if (total === 16) return up >= 2 && up <= 6 ? 'stand' : 'hit';
  if (total === 15) return up >= 2 && up <= 6 ? 'stand' : 'hit';
  if (total === 14) return up >= 2 && up <= 6 ? 'stand' : 'hit';
  if (total === 13) return up >= 2 && up <= 6 ? 'stand' : 'hit';
  if (total === 12) return up >= 4 && up <= 6 ? 'stand' : 'hit';
  if (total === 11) return canDouble && up >= 2 && up <= 10 ? 'double' : 'hit';
  if (total === 10) return canDouble && up >= 2 && up <= 9 ? 'double' : 'hit';
  if (total === 9) return canDouble && up >= 3 && up <= 6 ? 'double' : 'hit';
  return 'hit';
}

function softDecision(total, up, canDouble) {
  // total 含一张按 11 计的 A
  if (total >= 19) return 'stand';
  if (total === 18) {
    if (canDouble && up >= 3 && up <= 6) return 'double';
    if (up >= 2 && up <= 8) return 'stand';
    return 'hit';
  }
  if (total === 17) return canDouble && up >= 3 && up <= 6 ? 'double' : 'hit';
  if (total === 16) return canDouble && up >= 4 && up <= 6 ? 'double' : 'hit';
  if (total === 15) return canDouble && up >= 4 && up <= 6 ? 'double' : 'hit';
  if (total === 14) return canDouble && up >= 5 && up <= 6 ? 'double' : 'hit';
  if (total === 13) return canDouble && up >= 5 && up <= 6 ? 'double' : 'hit';
  return 'hit';
}

function pairDecision(rank, up, canSplit, canDouble) {
  const v = upValue(rank);
  const r = rank;
  if (r === 'A') return canSplit ? 'split' : 'hit';
  if (r === 'T') return 'stand';
  if (r === '9') {
    if (canSplit && ((v >= 2 && v <= 6) || v === 8 || v === 9)) return 'split';
    return 'stand';
  }
  if (r === '8') return canSplit ? 'split' : 'hit';
  if (r === '7') return canSplit && v >= 2 && v <= 7 ? 'split' : hardDecision(14, up, canDouble);
  if (r === '6') return canSplit && v >= 2 && v <= 6 ? 'split' : hardDecision(12, up, canDouble);
  if (r === '5') return canDouble && v >= 2 && v <= 9 ? 'double' : 'hit';
  if (r === '4') return canSplit && (v === 5 || v === 6) ? 'split' : 'hit';
  if (r === '3' || r === '2') return canSplit && v >= 2 && v <= 7 ? 'split' : 'hit';
  return 'hit';
}

/**
 * @param {{cards:Array, total:number, soft:boolean}} hand 当前手牌（引擎快照）
 * @param {string} dealerUp 庄家明牌 rank
 * @param {{canDouble:boolean, canSplit:boolean, handsCount:number}} opts
 */
export function aiDecide(hand, dealerUp, opts = {}) {
  const up = upValue(dealerUp);
  const canDouble = !!opts.canDouble;
  const canSplit = !!opts.canSplit;
  const cards = hand.cards || [];

  if (cards.length === 2 && cards[0].rank === cards[1].rank) {
    const d = pairDecision(cards[0].rank, up, canSplit, canDouble);
    if (d !== 'hit') return d;
  }
  if (hand.soft) return softDecision(hand.total, up, canDouble);
  return hardDecision(hand.total, up, canDouble);
}

/** 保险永远不买（数学上不划算） */
export function aiInsurance() {
  return false;
}

/** 下注：以最小注为基准，偶尔加码 */
export function aiChooseBet(player, cfg, rng = Math.random) {
  const min = cfg.minBet;
  const max = Math.min(cfg.maxBet, player.stack);
  if (max < min) return 0; // 筹码不够 → 本局观望，等补码
  const roll = rng();
  let mult = 1;
  if (roll > 0.86) mult = 5;
  else if (roll > 0.68) mult = 2;
  else if (roll > 0.4) mult = 1;
  let amount = min * mult;
  if (amount > max) amount = max;
  amount = Math.floor(amount / 10) * 10;
  if (amount < min) amount = Math.min(min, max);
  return amount;
}
