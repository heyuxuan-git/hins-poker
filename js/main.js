import { PokerGame } from './game.js';
import { cardDisplay } from './deck.js';
import { evaluateHand } from './evaluator.js';
import { NetClient, buildSeatPlan, defaultWsUrl, AVATAR_CHOICES } from './net.js';
import { setMuted, isMuted } from './audio.js';
import { recommendHeroAction, POKER_TERMS } from './coach.js';

const SEAT_KEYS = ['bottom-right', 'bottom-left', 'left', 'top-left', 'top-right', 'right'];

const seatEls = Object.fromEntries(
  SEAT_KEYS.map((key) => [key, document.getElementById(`seat-${key}`)]),
);

const boardEl = document.getElementById('board');
const potAmountEl = document.getElementById('pot-amount');
const toastEl = document.getElementById('toast');
const actionsEl = document.getElementById('actions');
const raiseRow = document.getElementById('raise-row');
const raiseSlider = document.getElementById('raise-slider');
const raiseAmountEl = document.getElementById('raise-amount');
const handNumEl = document.getElementById('hand-num');
const blindsEl = document.getElementById('blinds');
const feltHandEl = document.getElementById('felt-hand');
const feltBlindsEl = document.getElementById('felt-blinds');
const winBannerSlot = document.getElementById('win-banner-slot');
const btnReset = document.getElementById('btn-reset');
const actionTimerEl = document.getElementById('action-timer');
const actionTimerNum = document.getElementById('action-timer-num');
const actionTimerFill = document.getElementById('action-timer-fill');
const quickRaisesEl = document.getElementById('quick-raises');
const btnMute = document.getElementById('btn-mute');
const btnRebuy = document.getElementById('btn-rebuy');
const btnTrain = document.getElementById('btn-train');
const lobbyAdv = document.getElementById('lobby-adv');
const actionLogEl = document.getElementById('action-log');
const coachBox = document.getElementById('coach-box');
const coachAction = document.getElementById('coach-action');
const coachReason = document.getElementById('coach-reason');
const coachTerm = document.getElementById('coach-term');
const coachTip = document.getElementById('coach-tip');
const termList = document.getElementById('term-list');

let trainMode = false;
let logRenderLen = 0;
let logHand = 0;

try {
  trainMode = localStorage.getItem('hins_poker_train') === '1';
} catch {
  /* ignore */
}

function refreshTrainBtn() {
  if (!btnTrain) return;
  btnTrain.classList.toggle('btn-train-on', trainMode);
  btnTrain.textContent = trainMode ? '训练中' : '训练';
}
refreshTrainBtn();

btnTrain?.addEventListener('click', () => {
  trainMode = !trainMode;
  try {
    localStorage.setItem('hins_poker_train', trainMode ? '1' : '0');
  } catch {
    /* ignore */
  }
  refreshTrainBtn();
  if (coachBox) coachBox.hidden = !trainMode;
  if (coachTip) coachTip.hidden = !trainMode || !lastState?.heroTurn;
  if (lastState) renderCoach(lastState);
});

function renderTermBook() {
  if (!termList) return;
  if (termList.childElementCount) return;
  const keys = ['button', 'blinds', 'open', 'raise', 'call', 'fold', 'check', 'flop', 'turn', 'river', 'showdown', 'draw', 'nuts', 'range', 'bluff'];
  for (const k of keys) {
    const p = document.createElement('p');
    p.textContent = POKER_TERMS[k] || '';
    termList.appendChild(p);
  }
}
renderTermBook();

function renderActionLog(state) {
  if (!actionLogEl) return;
  const log = state.actionLog || [];
  const hand = state.handNumber || 0;
  if (hand !== logHand) {
    actionLogEl.innerHTML = '';
    logRenderLen = 0;
    logHand = hand;
  }
  if (log.length < logRenderLen) {
    actionLogEl.innerHTML = '';
    logRenderLen = 0;
  }
  for (let i = logRenderLen; i < log.length; i++) {
    const item = log[i];
    const div = document.createElement('div');
    div.className = `log-item ${item.type || ''}`;
    div.innerHTML = `<span class="log-name">${item.name}</span>${item.text || ''}`;
    actionLogEl.appendChild(div);
  }
  logRenderLen = log.length;
  actionLogEl.scrollTop = actionLogEl.scrollHeight;
}

function renderCoach(state) {
  if (!trainMode) return;
  const tip = recommendHeroAction(state);
  if (coachBox) coachBox.hidden = !tip;
  if (coachTip) coachTip.hidden = !tip;
  if (!tip) return;
  if (coachAction) coachAction.textContent = tip.action;
  if (coachReason) coachReason.textContent = tip.reason;
  if (coachTerm) coachTerm.textContent = tip.term;
  if (coachTip) coachTip.textContent = `${tip.action} · ${tip.reason}`;
}

let lastState = null;
let raiseTarget = 40;
let currentRaiseBtn = null;
let currentRaiseBb = 20;
let toastTimer = 0;

/** Toast: show briefly then auto-hide (keeps top chrome from sticking around). */
function setToastMessage(msg) {
  if (!toastEl) return;
  const text = msg || '';
  if (toastEl.textContent !== text) toastEl.textContent = text;
  window.clearTimeout(toastTimer);
  if (!text) {
    toastEl.classList.add('is-gone');
    return;
  }
  toastEl.classList.remove('is-gone');
  toastTimer = window.setTimeout(() => {
    toastEl.classList.add('is-gone');
  }, 4200);
}

/** Cached DOM per seat so we never wipe/rebuild on every action */
const seatCache = new Map();
const boardCache = [];
let actionsSignature = '';
let winBannerKey = '';

/** Force action bar rebuild on next render */
function actionsSignatureReset() {
  actionsSignature = '';
}

// game.js actHero calls this if present
globalThis.actionsSignatureReset = actionsSignatureReset;

function formatChips(n) {
  return Number(n).toLocaleString('zh-CN');
}

/** Display all amounts as big blinds, e.g. 12.5bb */
function formatBb(n, bb) {
  const unit = Number(bb) || 20;
  const v = Number(n) / unit;
  if (!Number.isFinite(v)) return formatChips(n);
  if (Number.isInteger(v)) return `${v}bb`;
  return `${v.toFixed(1)}bb`;
}

function currentBbUnit() {
  return currentRaiseBb || lastState?.bigBlind || 20;
}

/** Seat action badge class from lastAction text (WePoker-style pills). */
function actionBadgeClass(label) {
  const t = String(label || '');
  if (!t || t === '思考中…') return t === '思考中…' ? 'is-think' : '';
  if (t.includes('全下') || t.toUpperCase().includes('ALL')) return 'is-allin';
  if (t.includes('弃牌') || t.includes('断线')) return 'is-fold';
  if (t.includes('加注') || t.includes('raise')) return 'is-raise';
  if (t.includes('跟注') || t.includes('过牌') || t.includes('check') || t.includes('call')) return 'is-call';
  if (t.includes('补码')) return 'is-think';
  return 'is-neutral';
}

/** Live hand strength for visible hole cards (showdown name wins if set). */
function liveHandName(player, community) {
  if (player.handName) return player.handName;
  const hole = player.cards || [];
  if (hole.length < 2) return '';
  // Face-down snapshots are {hidden:true} — never invent a hand name
  if (!hole[0]?.rank || !hole[1]?.rank) return '';
  const all = [...hole, ...(community || [])];
  if (all.some((c) => !c?.rank || !c?.suit)) return '';
  if (all.length >= 5) {
    try {
      return evaluateHand(all).name;
    } catch {
      return '';
    }
  }
  if (hole[0].rank === hole[1].rank) return `对${hole[0].rank}`;
  return '';
}

/** Show raise amount in bb chips (slider still stores chips). */
function paintRaiseBb(chips) {
  const unit = currentBbUnit();
  const v = Number(chips) / unit;
  if (!Number.isFinite(v)) {
    if (raiseAmountEl) raiseAmountEl.value = String(chips);
  } else {
    raiseAmountEl.value = Number.isInteger(v) ? String(v) : v.toFixed(1);
  }
  const label = `加注 ${formatBb(chips, unit)}`;
  if (currentRaiseBtn) {
    currentRaiseBtn.textContent = label;
    currentRaiseBtn.dataset.amount = String(chips);
  }
  // Keep slider in sync with chip value
  if (raiseSlider && Number(raiseSlider.value) !== Number(chips)) {
    raiseSlider.value = String(chips);
  }
}

function parseRaiseBbInput(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return raiseTarget;
  // Interpret as bb → chips
  return clampRaise(n * currentBbUnit());
}

function cardKey(card) {
  if (!card) return 'empty';
  if (card.hidden) return 'back';
  return card.id || `${card.rank}${card.suit}`;
}

function buildCardEl(card, { board = false } = {}) {
  if (!card) return null;
  if (card.hidden) {
    const el = document.createElement('div');
    el.className = 'pcard back deal-in';
    el.setAttribute('aria-label', '暗牌');
    return el;
  }
  const d = cardDisplay(card);
  const el = document.createElement('div');
  el.className = `pcard ${board ? 'board-in' : 'deal-in'}${d.isRed ? ' red' : ''}`;
  el.setAttribute('aria-label', `${d.rank}${d.suit}`);
  el.innerHTML = `
    <div class="corner">
      <div class="rank">${d.rank}</div>
      <div class="suit">${d.suit}</div>
    </div>
  `;
  return el;
}

function ensureSeatScaffold(el) {
  let cache = seatCache.get(el);
  if (cache) return cache;

  el.innerHTML = `
    <div class="seat-cards"></div>
    <div class="seat-body">
      <div class="avatar-wrap">
        <div class="avatar-glow"></div>
        <div class="avatar avatar-letter" data-tone="0" role="img" aria-label="">
          <span class="avatar-initial"></span>
          <span class="avatar-pie" aria-hidden="true"></span>
        </div>
        <span class="online-dot" title="在线" hidden></span>
        <span class="dealer-btn" title="庄家" hidden>D</span>
      </div>
      <div class="plate">
        <div class="player-name">
          <span class="player-name-text"></span>
          <span class="ai-tag" hidden>AI</span>
        </div>
        <div class="player-stack"></div>
        <div class="bet-row">
          <span class="chip-stack" aria-hidden="true">
            <i></i><i></i><i></i><i></i>
          </span>
          <span class="player-bet"></span>
        </div>
        <div class="player-action"></div>
        <div class="hand-tag"></div>
      </div>
    </div>
  `;

  cache = {
    cards: el.querySelector('.seat-cards'),
    avatar: el.querySelector('.avatar'),
    initial: el.querySelector('.avatar-initial'),
    pie: el.querySelector('.avatar-pie'),
    onlineDot: el.querySelector('.online-dot'),
    name: el.querySelector('.player-name-text'),
    aiTag: el.querySelector('.ai-tag'),
    dealer: el.querySelector('.dealer-btn'),
    stack: el.querySelector('.player-stack'),
    betRow: el.querySelector('.bet-row'),
    bet: el.querySelector('.player-bet'),
    chipStack: el.querySelector('.chip-stack'),
    action: el.querySelector('.player-action'),
    hand: el.querySelector('.hand-tag'),
    cardEls: [],
    cardKeys: [],
    avatarKey: '',
  };
  seatCache.set(el, cache);
  return cache;
}

function syncCards(container, cache, cards) {
  const keys = (cards || []).map(cardKey);
  const same =
    keys.length === cache.cardKeys.length &&
    keys.every((k, i) => k === cache.cardKeys[i]);

  if (same) return;

  cache.cardKeys = keys;
  container.innerHTML = '';
  cache.cardEls = keys.map((_, i) => {
    const node = buildCardEl(cards[i]);
    container.appendChild(node);
    return node;
  });
}

/** Apple Contacts-style initial from display name (CJK first char or A–Z). */
function avatarInitial(name) {
  const s = String(name || '').trim();
  if (!s) return '?';
  return s[0];
}

/** Stable tone 0–5 from avatar key / name so seats stay recognizable. */
function avatarTone(key, name) {
  const s = String(key || name || 'x');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 6;
}

function renderSeat(el, player, state) {
  if (!el) return;
  const cache = ensureSeatScaffold(el);
  const isWinner = (state.winners || []).some((w) => w.id === player.id);

  const layout = el.dataset.seat || '';
  const classes = ['seat'];
  if (layout) classes.push(layout);
  if (player.folded) classes.push('folded');
  if (player.isCurrent) classes.push('current');
  if (isWinner) classes.push('winner');
  if (player.isThinking) classes.push('thinking');
  if (player.isHero) classes.push('is-hero');
  // Offline = human seat not in live roster (solo / AI always online)
  let online = true;
  if (mode === 'host' || mode === 'guest') {
    if (!player.isAI) {
      online = !net?.roster?.length || net.roster.some((r) => r.seat === player.id);
    }
  }
  if (player.isEmpty) classes.push('empty-seat');
  if (!online) classes.push('offline');
  const nextClass = classes.join(' ');
  if (el.className !== nextClass) el.className = nextClass;

  syncCards(cache.cards, cache, player.cards);

  // Letter avatar — no PNG dependency (Apple Contacts style)
  const initial = player.isEmpty ? '+' : avatarInitial(player.name);
  const tone = player.isEmpty ? 'empty' : String(avatarTone(player.avatar || player.name, player.name));
  if (cache.initial && cache.initial.textContent !== initial) {
    cache.initial.textContent = initial;
    if (cache.avatar) cache.avatar.setAttribute('aria-label', player.isEmpty ? '空位' : player.name || '');
  }
  if (cache.avatar && cache.avatar.dataset.tone !== tone) {
    cache.avatar.dataset.tone = tone;
  }

  if (cache.aiTag) {
    const showAi = !!player.isAI;
    if (cache.aiTag.hidden === showAi) cache.aiTag.hidden = !showAi;
  }

  if (cache.onlineDot) {
    const showDot = (mode === 'host' || mode === 'guest') && !player.isAI && !player.isEmpty && online;
    if (cache.onlineDot.hidden === showDot) cache.onlineDot.hidden = !showDot;
  }

  if (cache.name.textContent !== player.name) cache.name.textContent = player.name;

  const rawAction = player.isThinking ? '思考中…' : player.lastAction || '';
  const actionText = rawAction.replace(/\s+\d+(\.\d+)?$/, (m) => {
    const n = Number(m.trim());
    if (!Number.isFinite(n) || n <= 0) return m;
    return ` ${formatBb(n, state.bigBlind)}`;
  });
  if (cache.action.textContent !== actionText) cache.action.textContent = actionText;
  const badge = actionBadgeClass(rawAction);
  if (cache.action.dataset.badge !== badge) {
    cache.action.dataset.badge = badge;
    cache.action.className = `player-action${badge ? ` ${badge}` : ''}`;
  }

  if (cache.dealer.hidden === !!player.isButton) cache.dealer.hidden = !player.isButton;

  const stackText = formatBb(player.stack, state.bigBlind);
  if (cache.stack.textContent !== stackText) cache.stack.textContent = stackText;

  const hasBet = player.bet > 0;
  // Fixed-size bet slot: never toggle display (avoids plate height jumps)
  if (hasBet) {
    cache.betRow.classList.remove('is-empty');
    const betText = formatBb(player.bet, state.bigBlind);
    if (cache.bet.textContent !== betText) cache.bet.textContent = betText;
    const chips = Math.min(4, Math.max(1, Math.ceil(player.bet / 50)));
    cache.chipStack.dataset.tier = String(chips);
  } else {
    cache.betRow.classList.add('is-empty');
    if (cache.bet.textContent !== '') cache.bet.textContent = '—';
    if (cache.chipStack.dataset.tier !== '0') cache.chipStack.dataset.tier = '0';
  }

  // Prefer live strength while hand is running; showdown handName wins when set
  const handText = liveHandName(player, state.community || []);
  if (cache.hand.textContent !== handText) cache.hand.textContent = handText;
}

function renderBoard(community) {
  for (let i = 0; i < 5; i++) {
    const card = community[i];
    const key = cardKey(card);
    const existing = boardCache[i];
    if (!existing || existing.key === key) continue;

    const node = card ? buildCardEl(card, { board: true }) : document.createElement('div');
    if (!card) node.className = 'card-slot';
    if (existing.node.parentNode === boardEl) {
      boardEl.replaceChild(node, existing.node);
    } else {
      boardEl.replaceChild(node, boardEl.children[i] || existing.node);
    }
    boardCache[i] = { key, node };
  }
}

function initBoardSlots() {
  boardEl.innerHTML = '';
  boardCache.length = 0;
  for (let i = 0; i < 5; i++) {
    const node = document.createElement('div');
    node.className = 'card-slot';
    boardEl.appendChild(node);
    boardCache[i] = { key: 'empty', node };
  }
}

function renderActions(state) {
  const viewerSeat = state.viewerSeat ?? 0;
  const hero =
    state.players.find((p) => p.isHero) ||
    state.players.find((p) => p.id === viewerSeat) ||
    state.players[0];
  const toCall = state.toCall || 0;
  const isHost = mode !== 'guest';
  const signature = [
    mode,
    state.phase,
    state.heroTurn ? 1 : 0,
    state.phase === 'idle' || state.phase === 'handover' ? (isHost ? 'start' : 'wait') : '',
    state.phase === 'showdown' ? 'showdown' : '',
    state.heroTurn ? (toCall === 0 ? 'check' : `call:${toCall}`) : '',
    state.heroTurn && hero?.stack ? `stack:${hero.stack}` : '',
    state.heroTurn ? `min:${state.minRaiseTo}|max:${state.maxRaiseTo}|cbet:${state.currentBet}` : '',
  ].join('|');

  if (signature === actionsSignature) return;
  actionsSignature = signature;

  actionsEl.innerHTML = '';
  raiseRow.hidden = true;
  actionTimerEl.hidden = true;
  quickRaisesEl.hidden = true;

  const idle = state.phase === 'idle';
  const handover = state.phase === 'handover';

  if (idle || handover) {
    if (!isHost) {
      const wait = document.createElement('div');
      wait.className = 'waiting';
      wait.textContent = idle ? '等待房主发牌…' : '等待房主开始下一局…';
      actionsEl.appendChild(wait);
      return;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'action-btn btn-start';
    btn.textContent = idle ? '发牌 · 开始新局' : '下一局';
    btn.addEventListener('click', () => doStart());
    actionsEl.appendChild(btn);
    return;
  }

  if (!state.heroTurn) {
    actionTimerEl.hidden = true;
    quickRaisesEl.hidden = true;
    quickRaisesEl.innerHTML = '';
    raiseRow.hidden = true;
    const wait = document.createElement('div');
    wait.className = 'waiting';
    const thinkingName = state.players.find((p) => p.isThinking)?.name;
    if (thinkingName) {
      wait.textContent = `${thinkingName} 思考中…`;
    } else {
      wait.textContent = state.phase === 'showdown' ? '摊牌中…' : '等待对手行动…';
    }
    actionsEl.appendChild(wait);
    return;
  }

  const canCheck = toCall === 0;
  const bb = state.bigBlind || 20;

  const fold = document.createElement('button');
  fold.type = 'button';
  fold.className = 'action-btn btn-fold';
  fold.textContent = '弃牌';
  fold.setAttribute('aria-label', '弃牌');
  fold.addEventListener('click', () => doAction({ type: 'fold' }));
  actionsEl.appendChild(fold);

  const checkCall = document.createElement('button');
  checkCall.type = 'button';
  if (canCheck) {
    checkCall.className = 'action-btn btn-check';
    checkCall.textContent = '过牌';
    checkCall.setAttribute('aria-label', '过牌');
    checkCall.disabled = !(state.heroTurn && toCall === 0);
    checkCall.addEventListener('click', () => doAction({ type: 'check' }));
  } else {
    checkCall.className = 'action-btn btn-call';
    const pay = Math.min(toCall, hero.stack);
    checkCall.textContent = `跟注 ${formatBb(pay, bb)}`;
    checkCall.setAttribute('aria-label', `跟注 ${formatBb(pay, bb)}`);
    checkCall.addEventListener('click', () => doAction({ type: 'call' }));
    if (hero.stack <= 0) checkCall.disabled = true;
  }
  actionsEl.appendChild(checkCall);

  const minTo = state.minRaiseTo || 0;
  const maxTo = state.maxRaiseTo || 0;
  const canRaise = maxTo > (state.currentBet || 0) && hero.stack > toCall;
  const bbUnit = bb;
  currentRaiseBb = bbUnit;

  const raiseBtn = document.createElement('button');
  raiseBtn.type = 'button';
  raiseBtn.className = 'action-btn btn-raise';
  const initRaise = clampRaise(Math.max(minTo, state.currentBet + (state.bigBlind || 20)));
  raiseTarget = initRaise;
  raiseBtn.dataset.amount = String(raiseTarget);
  raiseBtn.textContent = canRaise ? `加注 ${formatBb(raiseTarget, bbUnit)}` : '加注（不可）';
  raiseBtn.disabled = !canRaise;
  currentRaiseBtn = canRaise ? raiseBtn : null;

  if (canRaise) {
    const sliderMin = Math.ceil(Math.min(minTo, maxTo) / CHIP_UNIT) * CHIP_UNIT;
    const sliderMax = Math.floor(maxTo / CHIP_UNIT) * CHIP_UNIT;
    raiseSlider.min = String(sliderMin);
    raiseSlider.max = String(Math.max(sliderMin, sliderMax));
    raiseSlider.step = String(CHIP_UNIT);
    raiseTarget = Math.min(Math.max(sliderMin, sliderMax), sliderMin);
    raiseSlider.value = String(raiseTarget);
    paintRaiseBb(raiseTarget);
    raiseRow.hidden = false;

    const pot = state.pot || 0;
    const thirdPot = clampRaise(state.currentBet + Math.round(pot / 3));
    const halfPot = clampRaise(state.currentBet + Math.round(pot / 2));
    const twoThirdPot = clampRaise(state.currentBet + Math.round((pot * 2) / 3));
    const fullPot = clampRaise(state.currentBet + pot);
    const presets = [
      { label: '1/3', amount: thirdPot },
      { label: '1/2', amount: halfPot },
      { label: '2/3', amount: twoThirdPot },
      { label: '底池', amount: fullPot },
      { label: '全下', amount: maxTo },
    ];
    quickRaisesEl.hidden = false;
    quickRaisesEl.innerHTML = '';
    const resolved = presets.map((p) => ({ ...p, amount: clampRaise(p.amount) }));
    for (const p of resolved) {
      const amount = p.amount;
      if (amount < sliderMin) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'quick-btn';
      b.textContent = p.label;
      // Always clickable — convenience presets, even if amounts collide
      b.addEventListener('click', () => {
        raiseTarget = clampRaise(amount);
        raiseSlider.value = String(raiseTarget);
        paintRaiseBb(raiseTarget);
      });
      quickRaisesEl.appendChild(b);
    }

    raiseBtn.addEventListener('click', () => {
      const amount = clampRaise(raiseTarget);
      if (!Number.isFinite(amount) || amount < sliderMin) return;
      if (amount >= hero.stack + hero.bet) {
        doAction({ type: 'allin', amount: hero.stack });
      } else {
        doAction({ type: 'raise', amount });
      }
    });
  } else {
    quickRaisesEl.hidden = true;
    quickRaisesEl.innerHTML = '';
    currentRaiseBtn = null;
  }

  actionsEl.appendChild(raiseBtn);

  if (hero.stack > 0 && hero.stack > toCall) {
    const allIn = document.createElement('button');
    allIn.type = 'button';
    allIn.className = 'action-btn btn-allin';
    allIn.textContent = `全下 ${formatBb(hero.stack, bb)}`;
    allIn.addEventListener('click', () => doAction({ type: 'allin', amount: hero.stack }));
    actionsEl.appendChild(allIn);
  }
}

function clearWinBanner() {
  winBannerKey = '';
  if (winBannerSlot) winBannerSlot.innerHTML = '';
  document.body.classList.remove('win-reveal');
  if (boardEl) boardEl.classList.remove('board-dim');
}

function renderWinBanner(state) {
  const primary = state.phase === 'handover' && state.winners?.length ? state.winners[0] : null;
  if (!primary) {
    if (winBannerSlot && winBannerSlot.childElementCount) {
      winBannerSlot.innerHTML = '';
    }
    document.body.classList.remove('win-reveal');
    if (boardEl) boardEl.classList.remove('board-dim');
    winBannerKey = '';
    return;
  }

  const cardsKey = (primary.bestCards || []).map((c) => c.id).join(',');
  const key = `${primary.id}:${primary.amount}:${primary.handName || ''}:${cardsKey}`;
  // Always ensure board dim while winner panel is up (even if key unchanged)
  document.body.classList.add('win-reveal');
  if (boardEl) boardEl.classList.add('board-dim');
  if (key === winBannerKey) return;
  winBannerKey = key;
  winBannerSlot.innerHTML = '';

  const wrap = document.createElement('div');
  wrap.className = 'win-panel';

  const label = primary.handName
    ? `${primary.name} · ${primary.handName} +${formatBb(primary.amount, state.bigBlind)}`
    : `${primary.name} +${formatBb(primary.amount, state.bigBlind)}`;
  const title = document.createElement('div');
  title.className = 'win-banner';
  title.textContent = label;
  wrap.appendChild(title);

  const best = primary.bestCards || [];
  if (best.length >= 5) {
    const row = document.createElement('div');
    row.className = 'win-cards';
    row.setAttribute('aria-label', '获胜五张牌');
    for (const c of best) {
      row.appendChild(buildCardEl(c, { board: false }));
    }
    wrap.appendChild(row);
  }

  // Push into hand history panel
  try {
    const hist = document.getElementById('hand-history');
    if (hist) {
      const item = document.createElement('div');
      item.className = 'hist-item';
      item.textContent = `#${state.handNumber} ${label}`;
      hist.prepend(item);
      while (hist.childElementCount > 12) hist.removeChild(hist.lastChild);
    }
  } catch {
    /* ignore */
  }

  winBannerSlot.appendChild(wrap);
}

function clearAvatarPies() {
  for (const el of Object.values(seatEls)) {
    const pie = el?.querySelector('.avatar-pie');
    if (pie) {
      pie.classList.remove('is-on');
      pie.style.setProperty('--pie-deg', '360deg');
    }
  }
}

/** Pie countdown on current player's avatar (black wedge shrinks clockwise). */
function updateAvatarPie(state) {
  const show =
    state.phase === 'preflop' ||
    state.phase === 'flop' ||
    state.phase === 'turn' ||
    state.phase === 'river';

  if (!show || !state.actionDeadline || state.currentPlayer == null) {
    clearAvatarPies();
    return;
  }

  const left = Math.max(0, state.actionDeadline - Date.now());
  const total = state.actionTimeoutMs || 30000;
  const ratio = total > 0 ? Math.max(0, Math.min(1, left / total)) : 0;
  const deg = ratio * 360;

  // Prefer DOM current seat (layout class) — more reliable than seat key
  let seatEl = document.querySelector('.seat.current');
  if (!seatEl) {
    const current = state.players.find((p) => p.id === state.currentPlayer || p.isCurrent);
    seatEl = current ? seatEls[current.seat] : null;
  }

  for (const el of Object.values(seatEls)) {
    if (!el) continue;
    const pie = el.querySelector('.avatar-pie');
    if (!pie) continue;
    if (el === seatEl) {
      pie.classList.add('is-on');
      pie.style.setProperty('--pie-deg', `${deg}deg`);
      pie.classList.toggle('is-urgent', left <= 8000);
    } else {
      pie.classList.remove('is-on', 'is-urgent');
      pie.style.setProperty('--pie-deg', '360deg');
    }
  }
}

function updateActionTimer(state) {
  // Avatar pie replaces the old bottom timer bar
  updateAvatarPie(state);
  actionTimerEl.hidden = true;
}

function render(state) {
  lastState = state;

  const potText = formatBb(state.pot, state.bigBlind);
  if (potAmountEl.textContent !== potText) potAmountEl.textContent = potText;

  const handText = state.handNumber > 0 ? String(state.handNumber) : '—';
  if (handNumEl.textContent !== handText) handNumEl.textContent = handText;
  if (feltHandEl && feltHandEl.textContent !== handText) feltHandEl.textContent = handText;

  const bb = state.bigBlind || 20;
  const sb = state.smallBlind || Math.round(bb / 2);
  const blindsText = `${formatBb(sb, bb)} / ${formatBb(bb, bb)}`;
  if (blindsEl && blindsEl.textContent !== blindsText) blindsEl.textContent = blindsText;
  if (feltBlindsEl && feltBlindsEl.textContent !== blindsText) feltBlindsEl.textContent = blindsText;

  const msg = state.message || '';
  setToastMessage(msg);

  renderBoard(state.community || []);

  for (const p of state.players) {
    renderSeat(seatEls[p.seat], p, state);
  }

  renderActions(state);
  renderWinBanner(state);
  updateActionTimer(state);
  refreshRebuyBtn(state);
  renderActionLog(state);
  renderCoach(state);
}

  // Smooth countdown between state emits — also when waiting on AI
  setInterval(() => {
    if (lastState) updateActionTimer(lastState);
  }, 200);

/* ===== Modes: solo | host | guest ===== */
let mode = 'solo';
let net = null;
let mySeat = 0;
let roomCode = null;
let humanSeats = new Set([0]);
let remoteState = null;

const game = new PokerGame((state) => {
  if (mode === 'guest') {
    // Guests only render host-synced state
    return;
  }
  render(state);
  if (mode === 'host') {
    // Fan-out personalized snapshots to each human
    for (const seat of humanSeats) {
      net?.send({ type: 'state', code: roomCode, state: game.snapshot(seat), toSeat: seat });
    }
    // Host still shows own view via render above
  }
});

function applyRemoteState(state) {
  remoteState = state;
  render(state);
}

/** iOS/Android status bar: match lobby light / game felt (immersive). */
function setStatusBarChrome(screen) {
  const isGame = screen === 'game';
  const color = isGame ? '#046a38' : '#f3f5f4';
  let theme = document.querySelector('meta[name="theme-color"]');
  if (!theme) {
    theme = document.createElement('meta');
    theme.setAttribute('name', 'theme-color');
    document.head.appendChild(theme);
  }
  theme.setAttribute('content', color);
  // Also paint <html> so translucent status bar never falls back to white
  const root = document.documentElement;
  root.classList.toggle('mode-game', isGame);
  root.style.backgroundColor = color;
  document.body.style.setProperty('--status-bar-bg', color);
  document.body.style.backgroundColor = color;
}

function showGame() {
  document.getElementById('lobby').hidden = true;
  document.getElementById('game-app').hidden = false;
  document.body.classList.add('mode-game');
  setStatusBarChrome('game');
}

function showLobby() {
  document.getElementById('lobby').hidden = false;
  document.getElementById('game-app').hidden = true;
  document.body.classList.remove('mode-game');
  setStatusBarChrome('lobby');
  const badge = document.getElementById('room-badge');
  if (badge) badge.hidden = true;
}

function setRoomBadge(code) {
  const badge = document.getElementById('room-badge');
  const el = document.getElementById('room-code');
  if (!el) return;
  if (!code) {
    el.hidden = true;
    if (badge) badge.hidden = true;
    return;
  }
  if (badge) badge.hidden = false;
  el.hidden = false;
  el.textContent = `邀请 ${code}`;
  el.title = `复制邀请链接（${currentWsUrl()}）`;
}

function setBrandSub(text) {
  const el = document.getElementById('brand-sub');
  if (el) el.textContent = text;
}

function doAction(action) {
  if (mode === 'guest') {
    net?.sendAction(action);
    // Rebuild buttons so a missed host ack doesn't leave a dead UI
    actionsSignature = '';
    if (lastState) render(lastState);
    return;
  }
  game.actHero(action);
  actionsSignature = '';
  // Always re-render from the live engine snapshot (not a possibly stale lastState)
  try {
    render(game.snapshot());
  } catch {
    if (lastState) render(lastState);
  }
}

document.getElementById('room-code').addEventListener('click', async () => {
  if (!roomCode) return;
  const url = buildInviteUrl(roomCode);
  try {
    await navigator.clipboard.writeText(url);
    const el = document.getElementById('brand-sub');
    if (el) {
      const prev = el.textContent;
      el.textContent = '邀请链接已复制';
      setTimeout(() => {
        el.textContent = prev;
      }, 1600);
    }
  } catch {
    window.prompt('复制这条邀请链接发给朋友：', url);
  }
});

function doStart() {
  if (mode === 'guest') return; // only host starts
  clearWinBanner();
  initBoardSlots();
  actionsSignature = '';
  logRenderLen = 0;
  // Host controls AI fill (solo always uses this flag too)
  game.setFillAi(mode === 'solo' ? true : currentFillAi());
  if (mode === 'host') net?.send({ type: 'start', code: roomCode });
  game.startHand();
}

function enterSolo() {
  mode = 'solo';
  net?.close();
  net = null;
  roomCode = null;
  mySeat = 0;
  humanSeats = new Set([0]);
  game.heroSeat = 0;
  game.setPlayers(
    [
      { name: '你', isAI: false, empty: false, avatar: 'hero' },
      { name: '陈哥', isAI: true, empty: false, avatar: 'chen', personality: 'tight' },
      { name: '小美', isAI: true, empty: false, avatar: 'mei', personality: 'maniac' },
      { name: '老周', isAI: true, empty: false, avatar: 'zhou', personality: 'balanced' },
      { name: '林姐', isAI: true, empty: false, avatar: 'lin', personality: 'tight' },
      { name: '阿凯', isAI: true, empty: false, avatar: 'kai', personality: 'aggressive' },
    ],
    0,
  );
  setRoomBadge(null);
  setBrandSub("No-Limit Hold'em");
  clearWinBanner();
  initBoardSlots();
  actionsSignature = '';
  if (actionLogEl) actionLogEl.innerHTML = '';
  logRenderLen = 0;
  showGame();
  game.emit();
}

function applySeatPlan(roster) {
  const plan = buildSeatPlan(roster, mySeat);
  humanSeats = new Set(plan.filter((p) => p.kind === 'human').map((p) => p.id));
  const desc = plan.map((p) => ({
    name: p.name,
    isAI: false,
    empty: p.kind === 'empty',
    personality: null,
    avatar: p.avatar,
  }));
  game.setPlayers(desc, mySeat);
  game.setFillAi(currentFillAi());
  actionsSignature = '';
  clearWinBanner();
  boardCache.forEach((slot, i) => {
    slot.key = 'empty';
  });
  initBoardSlots();
  if (actionLogEl) actionLogEl.innerHTML = '';
  logRenderLen = 0;
  game.emit();
}

const CHIP_UNIT = 10;

function clampRaise(n) {
  const min = Number(raiseSlider.min) || 0;
  const max = Number(raiseSlider.max) || 0;
  if (!Number.isFinite(n)) return min;
  // Snap to chip unit (10), then clamp
  const snapped = Math.round(n / CHIP_UNIT) * CHIP_UNIT;
  return Math.min(max, Math.max(min, snapped));
}

function syncRaiseFromSlider() {
  raiseTarget = clampRaise(Number(raiseSlider.value));
  raiseSlider.value = String(raiseTarget);
  paintRaiseBb(raiseTarget);
}

function syncRaiseFromInput() {
  raiseTarget = parseRaiseBbInput(raiseAmountEl.value);
  raiseSlider.value = String(raiseTarget);
  paintRaiseBb(raiseTarget);
}

raiseSlider.addEventListener('input', syncRaiseFromSlider);

raiseAmountEl.addEventListener('input', () => {
  const raw = raiseAmountEl.value.trim();
  if (raw === '') return;
  const n = Number(raw);
  if (Number.isNaN(n)) return;
  // User types in bb
  raiseTarget = clampRaise(n * currentBbUnit());
  raiseSlider.value = String(raiseTarget);
});

raiseAmountEl.addEventListener('change', syncRaiseFromInput);
raiseAmountEl.addEventListener('blur', syncRaiseFromInput);

btnReset.addEventListener('click', () => {
  if (stateBusy()) return;
  if (mode === 'guest') return;
  actionsSignature = '';
  winBannerKey = '';
  if (mode === 'host') net?.send({ type: 'reset', code: roomCode });
  game.resetTournament();
});

function stateBusy() {
  return lastState && !['idle', 'handover'].includes(lastState.phase);
}

document.addEventListener('keydown', (e) => {
  // Don't steal keys while typing a raise amount
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) {
    return;
  }
  if (!lastState?.heroTurn) return;
  const k = e.key.toLowerCase();
  if (k === 'f') doAction({ type: 'fold' });
  if (k === 'c') {
    if (lastState.toCall === 0) doAction({ type: 'check' });
    else doAction({ type: 'call' });
  }
  if (k === 'r') {
    const btn = actionsEl.querySelector('.btn-raise');
    if (btn && !btn.disabled) btn.click();
  }
});

/* ===== Lobby ===== */
const lobbyName = document.getElementById('lobby-name');
const lobbyCodeInput = document.getElementById('lobby-code');
const lobbyWs = document.getElementById('lobby-ws');
const lobbyError = document.getElementById('lobby-error');
const lobbyHint = document.getElementById('lobby-hint');
const lobbyStatus = document.getElementById('lobby-status');
const lobbyInvite = document.getElementById('lobby-invite');
const inviteLinkEl = document.getElementById('invite-link');
const btnLeave = document.getElementById('btn-leave');
const btnCreate = document.getElementById('btn-create');
const btnJoin = document.getElementById('btn-join');
const btnSolo = document.getElementById('btn-solo');

let connecting = false;

function lobbyNameVal() {
  return (lobbyName.value || '').trim().slice(0, 12) || null;
}

/* Avatar picker */
const avatarPicker = document.getElementById('avatar-picker');
let selectedAvatar = 'hero';
try {
  selectedAvatar = localStorage.getItem('hins_poker_avatar') || 'hero';
} catch {
  /* ignore */
}

function currentAvatar() {
  return selectedAvatar || 'hero';
}

const fillAiEl = document.getElementById('fill-ai');
try {
  const savedFill = localStorage.getItem('hins_poker_fill_ai');
  if (fillAiEl && savedFill != null) fillAiEl.checked = savedFill !== '0';
} catch {
  /* ignore */
}

function currentFillAi() {
  return fillAiEl ? !!fillAiEl.checked : true;
}

fillAiEl?.addEventListener('change', () => {
  try {
    localStorage.setItem('hins_poker_fill_ai', fillAiEl.checked ? '1' : '0');
  } catch {
    /* ignore */
  }
  game.setFillAi(currentFillAi());
});

function buildAvatarPicker() {
  if (!avatarPicker) return;
  avatarPicker.innerHTML = '';
  AVATAR_CHOICES.forEach((a, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'avatar-opt' + (a.id === selectedAvatar ? ' is-on' : '');
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', a.id === selectedAvatar ? 'true' : 'false');
    b.title = a.label;
    const letter = avatarInitial(a.label);
    b.innerHTML = `<span class="avatar-letter picker-letter" data-tone="${i % 6}"><span class="avatar-initial">${letter}</span></span>`;
    b.addEventListener('click', () => {
      selectedAvatar = a.id;
      try {
        localStorage.setItem('hins_poker_avatar', a.id);
      } catch {
        /* ignore */
      }
      buildAvatarPicker();
    });
    avatarPicker.appendChild(b);
  });
}
buildAvatarPicker();

function saveName(n) {
  try {
    if (n) localStorage.setItem('hins_poker_name', n);
  } catch {
    /* ignore */
  }
}

function currentWsUrl() {
  const raw = ((lobbyWs && lobbyWs.value) || '').trim() || defaultWsUrl();
  let u = raw.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  if (!/\/ws$/i.test(u) && !/localhost|127\.0\.0\.1/.test(u) && /^wss?:\/\/[^/]+$/i.test(u)) {
    u = `${u}/ws`;
  }
  return u;
}

function saveWsUrl(u) {
  try {
    localStorage.setItem('hins_poker_ws', u);
  } catch {
    /* ignore */
  }
}

function showLobbyError(msg) {
  if (!msg) {
    lobbyError.hidden = true;
    lobbyError.textContent = '';
    return;
  }
  lobbyError.hidden = false;
  lobbyError.textContent = msg;
}

function setLobbyStatus(msg) {
  if (!msg) {
    lobbyStatus.hidden = true;
    lobbyStatus.textContent = '';
    return;
  }
  lobbyStatus.hidden = false;
  lobbyStatus.textContent = msg;
}

function setBusy(busy, status) {
  connecting = busy;
  btnCreate.disabled = busy;
  btnJoin.disabled = busy;
  btnSolo.disabled = busy;
  if (busy) setLobbyStatus(status || '连接中…');
  else setLobbyStatus('');
}

/** Accept 6-char code, or paste a full invite URL and extract ws + room */
function parseJoinInput(raw) {
  const s = (raw || '').trim();
  if (!s) return { code: null, ws: null };

  // Full URL invite
  try {
    if (/^https?:\/\//i.test(s) || s.includes('?ws=') || s.includes('#room=')) {
      const url = new URL(s, location.href);
      const ws = url.searchParams.get('ws');
      const m = (url.hash || '').match(/room=([A-Z0-9]{4,8})/i);
      const code = m ? m[1].toUpperCase() : null;
      return { code, ws: ws || null };
    }
  } catch {
    /* fall through */
  }

  // Bare code (allow spaces/dashes)
  const cleaned = s.replace(/[\s-]/g, '').toUpperCase();
  if (/^[A-Z0-9]{4,8}$/.test(cleaned)) {
    return { code: cleaned, ws: null };
  }
  return { code: null, ws: null };
}

function buildInviteUrl(code, game) {
  const origin = location.origin + location.pathname;
  const g = game ? `&game=${encodeURIComponent(game)}` : '';
  return `${origin}?ws=${encodeURIComponent(currentWsUrl())}#room=${code}${g}`;
}

function showInvite(code) {
  const url = buildInviteUrl(code);
  lobbyInvite.hidden = false;
  lobbyInvite.style.display = '';
  inviteLinkEl.value = url;
  setLobbyStatus(`房间 ${code} · 把下面整条链接发给朋友（含服务器，勿用旧开黑链）`);
}

/** Human-readable multiplayer connect failure (Plan A / missing ?ws=). */
function multiplayerConnectError(err) {
  const raw = (err && err.message) || '';
  const ws = (() => {
    try {
      return currentWsUrl();
    } catch {
      return '';
    }
  })();
  const hasExplicitWs = new URLSearchParams(location.search).has('ws');
  const looksLocal = /localhost|127\.0\.0\.1/.test(ws);
  const isGhPages = /github\.io$/.test(location.hostname);

  if (!hasExplicitWs && isGhPages && !looksLocal) {
    return (
      '连不上联机服务。请在电脑运行 ./start-lobby.sh，' +
      '再打开终端打印的带 ?ws=wss://… 的开黑链接；' +
      '或在「服务器」里填写朋友发来的地址。'
    );
  }
  if (/超时|timeout/i.test(raw)) {
    return '连接超时：服务器未启动或地址不对。确认 start-lobby.sh 仍在运行，并用最新开黑链接。';
  }
  if (/无法连接|failed|ECONN/i.test(raw)) {
    return '无法连接房间服务：请检查 ?ws= 地址，或让房主重新运行 ./start-lobby.sh 并发新链接。';
  }
  return raw || '无法连接联机服务器，请检查服务器地址';
}

/* Single-screen lobby: solo / room mode switch */
const modeSoloBtn = document.getElementById('mode-solo');
const modeRoomBtn = document.getElementById('mode-room');
const dockMode = document.getElementById('dock-mode');
const dockSub = document.getElementById('dock-sub');
const dockRoom = document.getElementById('dock-room');
const fillAiWrap = document.getElementById('fill-ai-wrap');
const roomCodeWrap = document.getElementById('room-code-wrap');
let lobbyMode = 'solo';

function applyLobbyMode(next) {
  lobbyMode = next === 'room' ? 'room' : 'solo';
  const isSolo = lobbyMode === 'solo';
  modeSoloBtn?.classList.toggle('is-on', isSolo);
  modeRoomBtn?.classList.toggle('is-on', !isSolo);
  modeSoloBtn?.setAttribute('aria-selected', isSolo ? 'true' : 'false');
  modeRoomBtn?.setAttribute('aria-selected', isSolo ? 'false' : 'true');

  // Force display via property — CSS display:grid must not beat [hidden]
  if (btnSolo) {
    btnSolo.hidden = !isSolo;
    btnSolo.style.display = isSolo ? '' : 'none';
  }
  if (dockRoom) {
    dockRoom.hidden = isSolo;
    dockRoom.style.display = isSolo ? 'none' : '';
  }
  if (fillAiWrap) {
    fillAiWrap.hidden = !isSolo;
    fillAiWrap.style.display = isSolo ? '' : 'none';
  }
  if (roomCodeWrap) {
    roomCodeWrap.hidden = isSolo;
    roomCodeWrap.style.display = isSolo ? 'none' : '';
  }
  if (dockMode) dockMode.textContent = isSolo ? '单机' : '房间';
  if (dockSub) dockSub.textContent = isSolo ? (currentFillAi() ? '5 AI' : '空位') : '联机';
  if (isSolo) {
    if (lobbyInvite) {
      lobbyInvite.hidden = true;
      lobbyInvite.style.display = 'none';
    }
    showLobbyError('');
  }
}

modeSoloBtn?.addEventListener('click', () => applyLobbyMode('solo'));
modeRoomBtn?.addEventListener('click', () => applyLobbyMode('room'));
fillAiEl?.addEventListener('change', () => {
  if (lobbyMode === 'solo' && dockSub) {
    dockSub.textContent = currentFillAi() ? '5 AI' : '空位';
  }
});

document.getElementById('btn-copy-invite').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(inviteLinkEl.value);
    setLobbyStatus('邀请链接已复制');
  } catch {
    inviteLinkEl.select();
    setLobbyStatus('请手动全选复制');
  }
});

// Prefill from URL / storage
let autoJoinCode = null;
let autoJoinBj = null;
(() => {
  const q = new URLSearchParams(location.search).get('ws');
  let savedWs = null;
  let savedName = null;
  try {
    savedWs = localStorage.getItem('hins_poker_ws');
    savedName = localStorage.getItem('hins_poker_name');
  } catch {
    /* ignore */
  }
  const isLocalHost =
    location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  // Don't prefill machine-local WS on public pages — friends would connect to their own localhost
  let initialWs = q || savedWs || '';
  if (!initialWs && isLocalHost) initialWs = defaultWsUrl();
  if (!q && initialWs && /127\.0\.0\.1|localhost/.test(initialWs) && !isLocalHost) {
    initialWs = '';
  }
  if (lobbyWs) lobbyWs.value = initialWs;
  if (lobbyName && savedName) lobbyName.value = savedName;
  if (q && lobbyAdv) lobbyAdv.open = true;

  const hash = location.hash || '';
  const m = hash.match(/room=([A-Z0-9]{4,8})/i);
  const gm = hash.match(/game=([a-z]+)/i);
  const hashGame = gm ? gm[1].toLowerCase() : '';
  if (m) {
    // 21点邀请：交给 21 点视图自动加入，不进德州流程
    if (hashGame === 'bj') autoJoinBj = m[1].toUpperCase();
    else {
      autoJoinCode = m[1].toUpperCase();
      if (lobbyCodeInput) lobbyCodeInput.value = autoJoinCode;
    }
  }

  lobbyCodeInput?.addEventListener('change', () => {
    const parsed = parseJoinInput(lobbyCodeInput.value);
    if (parsed.ws && lobbyWs) {
      lobbyWs.value = parsed.ws;
      if (lobbyAdv) lobbyAdv.open = true;
    }
    if (parsed.code) lobbyCodeInput.value = parsed.code;
  });

  lobbyName?.addEventListener('change', () => saveName(lobbyNameVal()));
})();

async function connectAs(role, code) {
  const url = currentWsUrl();
  saveWsUrl(url);
  saveName(lobbyNameVal());
  const avatar = currentAvatar();
  net = new NetClient({
    onMessage: handleNetMessage,
    onStatus: () => {},
  });
  await net.connect(url);
  mode = role;
  if (role === 'host') net.create(lobbyNameVal() || '房主', avatar);
  else net.join(code, lobbyNameVal() || '玩家', avatar);
}

btnSolo.addEventListener('click', () => enterSolo());

btnCreate.addEventListener('click', async () => {
  showLobbyError('');
  if (connecting) return;
  setBusy(true, '正在创建房间…');
  try {
    await connectAs('host');
  } catch (err) {
    setBusy(false);
    showLobbyError(multiplayerConnectError(err));
    net = null;
  }
});

btnJoin.addEventListener('click', async () => {
  showLobbyError('');
  if (connecting) return;

  const parsed = parseJoinInput(lobbyCodeInput?.value || '');
  if (parsed.ws && lobbyWs) lobbyWs.value = parsed.ws;
  const code = parsed.code || autoJoinCode;
  if (!code) {
    showLobbyError('请输入 6 位房间码，或粘贴朋友发来的邀请链接');
    lobbyCodeInput?.focus();
    return;
  }
  if (lobbyCodeInput) lobbyCodeInput.value = code;

  setBusy(true, `正在加入房间 ${code}…`);
  try {
    await connectAs('guest', code);
  } catch (err) {
    setBusy(false);
    showLobbyError(multiplayerConnectError(err));
    net = null;
  }
});

// Enter key = join (or create if focused on create fields)
lobbyCodeInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    btnJoin.click();
  }
});

// Invite link: auto-join
if (autoJoinCode) {
  setLobbyStatus(`检测到邀请，正在加入房间 ${autoJoinCode}…`);
  setTimeout(() => {
    if (mode === 'solo' && !net && !connecting) {
      btnJoin.click();
    }
  }, 250);
}

btnLeave.addEventListener('click', () => {
  net?.close();
  net = null;
  mode = 'solo';
  roomCode = null;
  showLobby();
});

function handleNetMessage(msg) {
  if (msg.type === 'created') {
    setBusy(false);
    roomCode = msg.code;
    mySeat = msg.seat;
    mode = 'host';
    setRoomBadge(roomCode);
    showInvite(roomCode);
    setBrandSub(`联机 · 房间 ${roomCode}`);
    applySeatPlan(msg.roster);
    showGame();
    return;
  }

  if (msg.type === 'joined') {
    setBusy(false);
    roomCode = msg.code;
    mySeat = msg.seat;
    mode = 'guest';
    setRoomBadge(roomCode);
    setBrandSub(`联机 · 房间 ${roomCode}`);
    applySeatPlan(msg.roster);
    showGame();
    return;
  }

  if (msg.type === 'player_join' || msg.type === 'player_leave') {
    if (mode === 'host') {
      if (msg.type === 'player_leave' && typeof msg.seat === 'number') {
        game.foldSeatIfIdleTurn(msg.seat);
      }
      if (game.phase === 'idle' || game.phase === 'handover') {
        applySeatPlan(msg.roster);
      }
    }
    return;
  }

  if (msg.type === 'rebuy' && mode === 'host') {
    if (typeof msg.seat === 'number') {
      game.rebuySeat(msg.seat);
      for (const seat of humanSeats) {
        net?.send({ type: 'state', code: roomCode, state: game.snapshot(seat), toSeat: seat });
      }
    }
    return;
  }

  if (msg.type === 'need_sync' && mode === 'host') {
    net?.send({
      type: 'state',
      code: roomCode,
      state: game.snapshot(msg.seat),
      toSeat: msg.seat,
    });
    return;
  }

  if (msg.type === 'state') {
    if (mode === 'guest' && (msg.toSeat == null || msg.toSeat === mySeat)) {
      applyRemoteState(msg.state);
    }
    return;
  }

  if (msg.type === 'action' && mode === 'host') {
    game.actRemote(msg.seat, msg.action);
    return;
  }

  if (msg.type === 'start' && mode === 'guest') {
    // Host will stream state; nothing to run
    return;
  }

  if (msg.type === 'error') {
    setBusy(false);
    // Stay on lobby so user can fix code/server
    if (document.getElementById('game-app')?.hidden === false && mode === 'guest') {
      showLobby();
    }
    let m = msg.message || '出错了';
    if (/房间不存在/.test(m)) {
      m = '房间不存在或已结束：请让房主用最新邀请链接重建房间';
    } else if (/已满|没有空位/.test(m)) {
      m = '房间已满（6 人）：请等下一局或换房';
    }
    showLobbyError(m);
    return;
  }

  if (msg.type === 'disconnected' || msg.type === 'room_closed') {
    setBusy(false);
    const reason =
      msg.type === 'room_closed'
        ? '房主已离开或房间已解散，请重新创建/加入'
        : '联机连接已断开';
    showLobbyError(reason);
    net = null;
    mode = 'solo';
    roomCode = null;
    showLobby();
  }
}

/* Mute */
function refreshMuteBtn() {
  if (btnMute) btnMute.textContent = isMuted() ? '🔇' : '🔊';
}
btnMute?.addEventListener('click', () => {
  setMuted(!isMuted());
  refreshMuteBtn();
});
refreshMuteBtn();

/* Rebuy — only when hero busted between hands */
btnRebuy?.addEventListener('click', () => {
  if (!lastState || (lastState.phase !== 'idle' && lastState.phase !== 'handover')) return;
  const hero = lastState.players.find((p) => p.isHero);
  if (!hero || hero.stack > 0) return;
  if (mode === 'guest') {
    net?.send({ type: 'rebuy', code: roomCode });
  } else {
    game.rebuySeat(game.heroSeat);
    if (mode === 'host') {
      for (const seat of humanSeats) {
        net?.send({ type: 'state', code: roomCode, state: game.snapshot(seat), toSeat: seat });
      }
    }
  }
});

function refreshRebuyBtn(state) {
  if (!btnRebuy) return;
  const betweenHands = !!state && (state.phase === 'idle' || state.phase === 'handover');
  const heroStack = state?.players?.find((p) => p.isHero)?.stack ?? 1;
  btnRebuy.hidden = !(betweenHands && heroStack === 0);
}

initBoardSlots();
showLobby();
applyLobbyMode('solo');
if (autoJoinCode) applyLobbyMode('room');

/* 21点：动态加载，失败也不影响德州「开始游戏」 */
(async () => {
  try {
    const { initBlackjack } = await import('./blackjack/app.js');
    const blackjack = initBlackjack({
      getSavedName: () => lobbyNameVal(),
      saveName,
      saveWsUrl,
      currentWsUrl,
      parseJoinInput,
      buildInviteUrl,
      setStatusBarChrome,
      showLobby,
      multiplayerConnectError,
      currentAvatar,
    });
    document.getElementById('btn-blackjack')?.addEventListener('click', () => {
      blackjack.open();
    });
    if (autoJoinBj) {
      window.setTimeout(() => blackjack.open({ autoJoin: autoJoinBj }), 80);
    }
  } catch (err) {
    console.warn('[poker] blackjack module failed to load (poker still works)', err);
    const bjBtn = document.getElementById('btn-blackjack');
    if (bjBtn) bjBtn.hidden = true;
  }
})();
