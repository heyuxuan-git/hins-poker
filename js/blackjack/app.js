/**
 * 21 点（澳门规则）视图控制器
 *
 * 房主（庄家）本地跑规则引擎并把状态广播给房间；客人只发动作、渲染收到的状态。
 * 单机模式 = 房主 + N 个 AI 玩家，流程推进逻辑完全一致。
 */
import { BlackjackTable } from './engine.js';
import { aiDecide, aiChooseBet, aiInsurance } from './ai.js';
import { NetClient } from '../net.js';
import { cardDisplay } from '../deck.js';

const AI_NAMES = ['阿凯', '林姐', '老周', '小美', '陈哥'];
const AI_AVATARS = ['kai', 'lin', 'zhou', 'mei', 'chen'];
const QUICK_BETS = [50, 100, 200, 500, 1000];
const DEALER_DELAY = 780;
const AI_DELAY = 950;
const INSURANCE_DELAY = 1100;
const RESOLVE_DELAY = 700;
const SETTLE_DELAY = 650;
const HUMAN_TIMEOUT = 30000;

let ctx = null;
let visible = false;
let mode = null; // 'solo' | 'host' | 'guest'
let table = null;
let net = null;
let roomCode = null;
let mySeat = 0;
let remote = null;
let timer = 0;
let toastTimer = 0;
let aiCount = 3;
let setupTab = 'solo';
let actionsSig = '';
let cardKeys = new WeakMap(); // 容器 -> 已渲染的牌序列（保住发牌动画）

const el = {};
const IDS = [
  'blackjack-app', 'bj-back', 'bj-room-code', 'bj-rules-btn', 'bj-rules', 'bj-rules-close',
  'bj-setup', 'bj-tab-solo', 'bj-tab-room', 'bj-pane-solo', 'bj-pane-room', 'bj-ai-count',
  'bj-name', 'bj-name-room', 'bj-start-solo', 'bj-create', 'bj-code-input', 'bj-join',
  'bj-invite', 'bj-invite-link', 'bj-copy-invite', 'bj-server-wrap', 'bj-ws',
  'bj-error', 'bj-status', 'bj-table', 'bj-felt', 'bj-shoe', 'bj-dtotal', 'bj-dcards',
  'bj-davatar', 'bj-dname', 'bj-dbank',
  'bj-banner', 'bj-players', 'bj-log', 'bj-actions', 'bj-toast',
];

/* ── 小工具 ───────────────────────────────────────────── */

function fmt(n) {
  return Number(n).toLocaleString('zh-CN');
}

function toast(msg) {
  const t = el['bj-toast'];
  if (!t) return;
  t.textContent = msg;
  t.classList.remove('is-gone');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.add('is-gone'), 2600);
}

function showErr(msg) {
  const e = el['bj-error'];
  if (!e) return;
  if (!msg) {
    e.hidden = true;
    e.textContent = '';
    return;
  }
  e.hidden = false;
  e.textContent = msg;
}

function showStatus(msg) {
  const s = el['bj-status'];
  if (!s) return;
  if (!msg) {
    s.hidden = true;
    s.textContent = '';
    return;
  }
  s.hidden = false;
  s.textContent = msg;
}

function clearTimer() {
  if (timer) {
    window.clearTimeout(timer);
    timer = 0;
  }
}

function schedule(fn, ms) {
  clearTimer();
  timer = window.setTimeout(() => {
    timer = 0;
    fn();
  }, ms);
}

function typedName() {
  const input = setupTab === 'room' ? el['bj-name-room'] : el['bj-name'];
  return ((input && input.value) || '').trim().slice(0, 12);
}

function playerName(fallback) {
  return typedName() || ctx.getSavedName() || fallback || '玩家';
}

function wsUrl() {
  const custom = (el['bj-ws'] && el['bj-ws'].value.trim()) || '';
  if (custom) return custom.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  return ctx.currentWsUrl();
}

/* ── 视图开关 ─────────────────────────────────────────── */

function showSetup() {
  el['bj-setup'].hidden = false;
  el['bj-table'].hidden = true;
  el['bj-actions'].hidden = true;
  el['bj-room-code'].hidden = true;
  actionsSig = '';
}

function showTable() {
  el['bj-setup'].hidden = true;
  el['bj-table'].hidden = false;
  el['bj-actions'].hidden = false;
  const codeBtn = el['bj-room-code'];
  if (roomCode) {
    codeBtn.hidden = false;
    codeBtn.textContent = `邀请 ${roomCode}`;
  } else {
    codeBtn.hidden = true;
  }
  actionsSig = '';
}

function openView(opts = {}) {
  visible = true;
  el['blackjack-app'].hidden = false;
  document.getElementById('lobby').hidden = true;
  document.getElementById('game-app').hidden = true;
  document.body.classList.add('mode-game', 'mode-bj');
  ctx.setStatusBarChrome('game');

  const saved = ctx.getSavedName() || '';
  if (el['bj-name'] && !el['bj-name'].value) el['bj-name'].value = saved;
  if (el['bj-name-room'] && !el['bj-name-room'].value) el['bj-name-room'].value = saved;

  showErr('');
  showStatus('');
  if (opts.autoJoin) {
    switchTab('room');
    showSetup();
    window.setTimeout(() => joinRoom(opts.autoJoin), 220);
    return;
  }
  if (table && mode) showTable();
  else showSetup();
}

function closeView() {
  visible = false;
  clearTimer();
  if (net) {
    net.close();
    net = null;
  }
  table = null;
  mode = null;
  roomCode = null;
  remote = null;
  actionsSig = '';
  cardKeys = new WeakMap();
  el['blackjack-app'].hidden = true;
  document.body.classList.remove('mode-bj');
  ctx.showLobby();
}

function switchTab(tab) {
  setupTab = tab === 'room' ? 'room' : 'solo';
  const solo = setupTab === 'solo';
  el['bj-tab-solo'].classList.toggle('is-on', solo);
  el['bj-tab-room'].classList.toggle('is-on', !solo);
  el['bj-tab-solo'].setAttribute('aria-selected', solo ? 'true' : 'false');
  el['bj-tab-room'].setAttribute('aria-selected', solo ? 'false' : 'true');
  el['bj-pane-solo'].hidden = !solo;
  el['bj-pane-room'].hidden = solo;
  showErr('');
}

/* ── 开局 ─────────────────────────────────────────────── */

function startSolo() {
  mode = 'solo';
  mySeat = 0;
  roomCode = null;
  remote = null;
  if (net) {
    net.close();
    net = null;
  }
  table = new BlackjackTable();
  table.addPlayer(0, playerName('庄家'), { avatar: ctx.currentAvatar(), stack: 0 });
  for (let i = 0; i < aiCount; i++) {
    table.addPlayer(i + 1, AI_NAMES[i % AI_NAMES.length], {
      avatar: AI_AVATARS[i % AI_AVATARS.length],
      isAI: true,
    });
  }
  showTable();
  autoAiBets();
  sync();
  tick();
}

async function createRoom() {
  showErr('');
  showStatus('正在创建房间…');
  try {
    const url = wsUrl();
    ctx.saveWsUrl(url);
    if (typedName()) ctx.saveName(typedName());
    net = new NetClient({ onMessage: handleMessage, onStatus: () => {} });
    await net.connect(url);
    net.create(playerName('庄家'), ctx.currentAvatar(), 'bj');
  } catch (err) {
    if (net) {
      net.close();
      net = null;
    }
    showStatus('');
    showErr(ctx.multiplayerConnectError(err));
  }
}

async function joinRoom(codeInput) {
  showErr('');
  const raw = codeInput != null ? codeInput : el['bj-code-input'].value;
  const parsed = ctx.parseJoinInput(raw);
  const code = parsed.code;
  if (!code) {
    showErr('请输入 6 位房间码，或粘贴朋友发来的邀请链接');
    el['bj-code-input']?.focus();
    return;
  }
  showStatus(`正在加入房间 ${code}…`);
  try {
    const url = wsUrl();
    ctx.saveWsUrl(url);
    if (typedName()) ctx.saveName(typedName());
    net = new NetClient({ onMessage: handleMessage, onStatus: () => {} });
    await net.connect(url);
    net.join(code, playerName('玩家'), ctx.currentAvatar(), 'bj');
    if (el['bj-code-input']) el['bj-code-input'].value = code;
  } catch (err) {
    if (net) {
      net.close();
      net = null;
    }
    showStatus('');
    showErr(ctx.multiplayerConnectError(err));
  }
}

function buildInvite(code) {
  return ctx.buildInviteUrl(code, 'bj');
}

/* ── 联机消息 ─────────────────────────────────────────── */

function handleMessage(msg) {
  if (msg.type === 'created') {
    showStatus('');
    mode = 'host';
    roomCode = msg.code;
    mySeat = 0;
    table = new BlackjackTable();
    table.addPlayer(0, playerName('庄家'), { avatar: ctx.currentAvatar(), stack: 0 });
    const url = buildInvite(roomCode);
    el['bj-invite'].hidden = false;
    el['bj-invite-link'].value = url;
    showStatus(`房间 ${roomCode} · 把下面整条链接发给朋友`);
    showTable();
    autoAiBets();
    sync();
    tick();
    return;
  }

  if (msg.type === 'joined') {
    showStatus('');
    mode = 'guest';
    roomCode = msg.code;
    mySeat = msg.seat;
    remote = null;
    showTable();
    render();
    return;
  }

  if (msg.type === 'player_join') {
    if (mode === 'host' && table && msg.seat !== 0) {
      table.addPlayer(msg.seat, msg.name || `玩家${msg.seat + 1}`, { avatar: msg.avatar || null });
      sync();
      tick();
    }
    return;
  }

  if (msg.type === 'player_leave') {
    if (mode === 'host' && table && typeof msg.seat === 'number') {
      table.removePlayer(msg.seat);
      sync();
      tick();
    }
    return;
  }

  if (msg.type === 'need_sync') {
    if (mode === 'host' && table && net) {
      net.send({
        type: 'state',
        code: roomCode,
        state: table.snapshot(msg.seat),
        toSeat: msg.seat,
      });
    }
    return;
  }

  if (msg.type === 'state') {
    if (mode === 'guest' && (msg.toSeat == null || msg.toSeat === mySeat)) {
      remote = msg.state;
      render();
      if (visible) tick();
    }
    return;
  }

  if (msg.type === 'action') {
    if (mode === 'host' && table) applyGuestAction(msg.seat, msg.action);
    return;
  }

  if (msg.type === 'error') {
    showStatus('');
    showErr(/房间不存在/.test(msg.message || '') ? '房间不存在或已结束，请用最新邀请链接' : msg.message || '出错了');
    if (net) {
      net.close();
      net = null;
    }
    mode = null;
    table = null;
    roomCode = null;
    showSetup();
    return;
  }

  if (msg.type === 'disconnected' || msg.type === 'room_closed') {
    showStatus('');
    showErr(msg.type === 'room_closed' ? '房主已离开或房间已解散' : '联机连接已断开');
    if (net) {
      net.close();
      net = null;
    }
    mode = null;
    table = null;
    roomCode = null;
    remote = null;
    clearTimer();
    showSetup();
  }
}

function applyGuestAction(seat, action) {
  if (!table || !action) return;
  const kind = action.kind;
  if (kind === 'bet') table.setBet(seat, action.amount);
  else if (kind === 'insurance') table.decideInsurance(seat, !!action.take);
  else if (kind === 'act') table.act(seat, action.value);
  else if (kind === 'rebuy') table.rebuy(seat);
  else if (kind === 'deal' && seat === 0) startDeal();
  else if (kind === 'next' && seat === 0) nextRound();
  sync();
  tick();
}

/** 把状态发给每位客人（每人一份带自己视角的快照） */
function sync() {
  render();
  if (mode !== 'host' || !table || !net || !roomCode) return;
  const guests = (net.roster || []).filter((r) => !r.isHost);
  for (const g of guests) {
    net.send({ type: 'state', code: roomCode, state: table.snapshot(g.seat), toSeat: g.seat });
  }
}

function send(action) {
  if (mode === 'guest') {
    net?.sendAction(action);
    return;
  }
  applyLocal(action);
}

function applyLocal(action) {
  if (!table) return;
  const kind = action.kind;
  if (kind === 'bet') table.setBet(mySeat, action.amount);
  else if (kind === 'insurance') table.decideInsurance(mySeat, !!action.take);
  else if (kind === 'act') table.act(mySeat, action.value);
  else if (kind === 'rebuy') table.rebuy(mySeat);
  else if (kind === 'deal') startDeal();
  else if (kind === 'next') nextRound();
  sync();
  tick();
}

function startDeal() {
  if (!table) return;
  const r = table.deal();
  if (!r.ok) {
    toast(r.message || '还不能发牌');
    return;
  }
  sync();
  tick();
}

function nextRound() {
  if (!table) return;
  const r = table.nextRound();
  if (!r.ok) {
    toast(r.message || '本局还没结束');
    return;
  }
  autoAiBets();
  sync();
  tick();
}

/** AI 自动下注 / 输光自动补码 */
function autoAiBets() {
  if (!table) return;
  for (const p of table.seated()) {
    if (!p.isAI) continue;
    if (p.stack < table.cfg.minBet) table.rebuy(p.seat);
    if (p.bet > 0) continue;
    const amount = aiChooseBet(p, table.cfg, table.rng);
    if (amount > 0) table.setBet(p.seat, amount);
  }
}

/* ── 流程推进（仅房主/单机驱动） ──────────────────────── */

function tick() {
  if (!visible || !table || mode === 'guest') return;
  clearTimer();
  const phase = table.phase;

  if (phase === 'betting') {
    const before = table.seated().map((p) => p.bet).join(',');
    autoAiBets();
    const after = table.seated().map((p) => p.bet).join(',');
    if (before !== after) sync();
    return;
  }

  if (phase === 'insurance') {
    const undecided = table.seated().filter((p) => p.bet > 0 && !p.insuranceDone);
    const ai = undecided.find((p) => p.isAI);
    if (ai) {
      schedule(() => {
        table.decideInsurance(ai.seat, aiInsurance());
        sync();
        tick();
      }, INSURANCE_DELAY);
      return;
    }
    if (undecided.length === 0) {
      schedule(() => {
        table.resolveInsurance();
        sync();
        tick();
      }, RESOLVE_DELAY);
      return;
    }
    schedule(() => {
      for (const p of undecided) {
        if (!p.isAI) table.decideInsurance(p.seat, false);
      }
      sync();
      tick();
    }, HUMAN_TIMEOUT);
    return;
  }

  if (phase === 'playing') {
    const seat = table.turnSeat;
    if (seat == null) return;
    const p = table.players.get(seat);
    if (!p) return;
    if (p.isAI) {
      schedule(() => {
        if (table.phase !== 'playing' || table.turnSeat !== seat) {
          tick();
          return;
        }
        const hand = p.hands[p.activeHand];
        const choice = aiDecide(hand, table.dealer.cards[0], {
          canDouble: table.canDouble(seat),
          canSplit: table.canSplit(seat),
          handsCount: p.hands.length,
        });
        const res = table.act(seat, choice);
        if (!res.ok) table.act(seat, 'stand');
        sync();
        tick();
      }, AI_DELAY);
      return;
    }
    schedule(() => {
      if (table.phase === 'playing' && table.turnSeat === seat) {
        table.act(seat, 'stand');
        toast(`${p.name} 超时，自动停牌`);
        sync();
        tick();
      }
    }, HUMAN_TIMEOUT);
    return;
  }

  if (phase === 'dealer') {
    if (!table.dealerFinished()) {
      schedule(() => {
        table.dealerStep();
        sync();
        tick();
      }, DEALER_DELAY);
      return;
    }
    schedule(() => {
      table.settle();
      sync();
      tick();
    }, SETTLE_DELAY);
    return;
  }
}

/* ── 渲染 ─────────────────────────────────────────────── */

function currentState() {
  if (mode === 'guest') return remote;
  return table ? table.snapshot(mySeat) : null;
}

function cardEl(card, idx) {
  const d = document.createElement('div');
  d.style.animationDelay = `${Math.min(idx, 6) * 0.07}s`;
  if (card.hidden) {
    d.className = 'pcard back deal-in';
    d.setAttribute('aria-label', '暗牌');
    return d;
  }
  const c = cardDisplay(card);
  d.className = `pcard deal-in${c.isRed ? ' red' : ''}`;
  d.setAttribute('aria-label', `${c.rank}${c.suit}`);
  d.innerHTML = `<div class="corner"><div class="rank">${c.rank}</div><div class="suit">${c.suit}</div></div>`;
  return d;
}

/** 只追加新牌 / 只替换翻开的暗牌，保住发牌动画 */
function renderCards(box, cards) {
  const key = cards.map((c) => (c.hidden ? 'back' : c.id)).join('|');
  const prev = cardKeys.get(box) || '';
  if (prev === key) return;
  const prevList = prev ? prev.split('|') : [];

  if (prevList.length < cards.length) {
    const grows = prevList.every((k, i) => (cards[i].hidden ? 'back' : cards[i].id) === k);
    if (grows) {
      for (let i = prevList.length; i < cards.length; i++) {
        box.appendChild(cardEl(cards[i], i - prevList.length));
      }
      cardKeys.set(box, key);
      return;
    }
  }

  if (prevList.length === cards.length && prevList.length > 0) {
    const kids = [...box.children];
    let ok = kids.length === cards.length;
    for (let i = 0; ok && i < cards.length; i++) {
      const want = cards[i].hidden ? 'back' : cards[i].id;
      if (prevList[i] === want) continue;
      if (kids[i]) box.replaceChild(cardEl(cards[i], 0), kids[i]);
      else ok = false;
    }
    if (ok) {
      cardKeys.set(box, key);
      return;
    }
  }

  box.innerHTML = '';
  cards.forEach((c, i) => box.appendChild(cardEl(c, i)));
  cardKeys.set(box, key);
}

function renderShoe(state) {
  if (!el['bj-shoe']) return;
  el['bj-shoe'].textContent = `剩 ${state.shoe.remaining} 张 · ${state.shoe.decks} 副牌`;
}

function renderDealer(state) {
  renderCards(el['bj-dcards'], state.dealer.cards);
  const t = el['bj-dtotal'];
  if (!t) return;
  t.classList.remove('is-bust', 'is-bj');
  if (state.dealer.hidden) {
    t.textContent = state.dealer.visibleTotal ? `${state.dealer.visibleTotal} + ?` : '';
  } else {
    const total = state.dealer.total;
    t.textContent = total == null ? '' : String(total);
    if (state.phase === 'settle' || state.phase === 'dealer') {
      if (state.results?.dealerBust) t.classList.add('is-bust');
      if (state.results?.dealerBJ) t.classList.add('is-bj');
    }
  }
  const host = state.players.find((p) => p.seat === 0);
  const nameEl = el['bj-dname'];
  if (nameEl) {
    const label = host ? host.name : '庄家';
    if (nameEl.textContent !== label) nameEl.textContent = label;
  }
  const av = el['bj-davatar'];
  if (av) {
    const initial = (host ? host.name : '庄').trim().charAt(0) || '庄';
    if (av.textContent !== initial) av.textContent = initial;
  }
  const bank = el['bj-dbank'];
  if (bank) {
    const txt = `资金 ${fmt(state.bank)}`;
    if (bank.textContent !== txt) bank.textContent = txt;
  }
}

function renderBanner(state) {
  const b = el['bj-banner'];
  if (!b) return;
  let text = state.message || '';
  if (state.phase === 'settle' && state.results) {
    const r = state.results;
    text = r.dealerBJ ? '庄家黑杰克' : r.dealerBust ? `庄家爆牌 ${r.dealerTotal}` : `庄家 ${r.dealerTotal} 点`;
  }
  if (!text) {
    b.hidden = true;
    return;
  }
  b.hidden = false;
  if (b.textContent !== text) b.textContent = text;
}

function renderLog(state) {
  const box = el['bj-log'];
  if (!box) return;
  const lines = (state.log || []).slice(-3);
  const html = lines.map((l) => `<span class="bj-log-item is-${l.kind}">${l.text}</span>`).join('');
  if (box.dataset.html !== html) {
    box.innerHTML = html;
    box.dataset.html = html;
  }
}

function seatStatus(p, state) {
  if (state.phase === 'settle' && p.lastResult) {
    const d = p.lastDelta;
    return {
      text: `${p.lastResult}${d > 0 ? ` +${fmt(d)}` : d < 0 ? ` ${fmt(d)}` : ''}`,
      tone: d > 0 ? 'win' : d < 0 ? 'lose' : 'push',
    };
  }
  if (p.sittingOut && state.phase !== 'betting') return { text: '观望', tone: 'muted' };
  if (state.phase === 'betting') {
    if (p.bet > 0) return { text: `下注 ${fmt(p.bet)}`, tone: 'bet' };
    return { text: '等待下注', tone: 'muted' };
  }
  if (state.phase === 'insurance') {
    if (p.needsInsurance) return { text: '选保险…', tone: 'warn' };
    if (p.insurance > 0) return { text: `保险 ${fmt(p.insurance)}`, tone: 'bet' };
  }
  if (state.phase === 'playing') {
    if (p.acting) return { text: '要牌中', tone: 'act' };
    if (p.hands.length && p.hands.every((h) => h.done)) return { text: '已停牌', tone: 'muted' };
  }
  if (p.bet > 0) return { text: `下注 ${fmt(p.bet)}`, tone: 'bet' };
  return { text: '', tone: '' };
}

function updateSeat(elSeat, p, state) {
  elSeat.classList.toggle('is-hero', !!p.isHero);
  elSeat.classList.toggle('is-acting', !!p.acting);
  elSeat.classList.toggle('is-multi', p.hands.length > 1);

  // 手牌
  const handsBox = elSeat.querySelector('.bj-hands');
  if (handsBox.children.length !== p.hands.length) {
    handsBox.innerHTML = '';
    p.hands.forEach(() => {
      const h = document.createElement('div');
      h.className = 'bj-hand';
      h.innerHTML = '<div class="bj-cards"></div><div class="bj-htotal"></div><div class="bj-hbet"></div>';
      handsBox.appendChild(h);
    });
  }
  p.hands.forEach((hand, i) => {
    const hEl = handsBox.children[i];
    if (!hEl) return;
    hEl.classList.toggle('is-active', p.acting && i === p.activeHand);
    hEl.classList.toggle('is-bust', !!hand.bust);
    hEl.classList.toggle('is-done', !!hand.done && !hand.bust);
    hEl.classList.toggle('is-bj', !!hand.blackjack);
    renderCards(hEl.querySelector('.bj-cards'), hand.cards);
    const totalEl = hEl.querySelector('.bj-htotal');
    const label = hand.bust ? '爆' : hand.blackjack ? 'BJ' : String(hand.total);
    if (totalEl.textContent !== label) totalEl.textContent = label;
    const betEl = hEl.querySelector('.bj-hbet');
    const betLabel = hand.bet ? `${fmt(hand.bet)}${hand.doubled ? ' ×2' : ''}${hand.split ? ' 分' : ''}` : '';
    if (betEl.textContent !== betLabel) betEl.textContent = betLabel;
  });

  // 名牌
  const avatar = elSeat.querySelector('.bj-avatar');
  const initial = (p.name || '?').trim().charAt(0);
  if (avatar.textContent !== initial) avatar.textContent = initial;
  avatar.dataset.tone = String(p.seat % 6);
  const nameEl = elSeat.querySelector('.bj-sname');
  if (nameEl.textContent !== p.name) nameEl.textContent = p.name;
  const stackEl = elSeat.querySelector('.bj-sstack');
  const stackTxt = `筹码 ${fmt(p.stack)}`;
  if (stackEl.textContent !== stackTxt) stackEl.textContent = stackTxt;

  // 状态徽章
  const st = seatStatus(p, state);
  const badge = elSeat.querySelector('.bj-status');
  if (badge.textContent !== st.text) badge.textContent = st.text;
  badge.className = `bj-status${st.tone ? ` is-${st.tone}` : ''}`;
  badge.hidden = !st.text;
}

function renderPlayers(state) {
  const box = el['bj-players'];
  if (!box) return;
  const seats = state.players.filter((p) => p.seat !== 0); // seat0 = 庄家，已单独渲染
  const wanted = seats.map((p) => String(p.seat));
  const have = [...box.children].map((n) => n.dataset.seat);

  if (have.join(',') !== wanted.join(',')) {
    // 先移除不在名单里的
    [...box.children].forEach((n) => {
      if (!wanted.includes(n.dataset.seat)) n.remove();
    });
    seats.forEach((p, i) => {
      const id = String(p.seat);
      let node = box.querySelector(`[data-seat="${id}"]`);
      if (!node) {
        node = document.createElement('div');
        node.className = 'bj-seat';
        node.dataset.seat = id;
        node.innerHTML = `
          <div class="bj-hands"></div>
          <div class="bj-plate">
            <div class="bj-avatar"></div>
            <div class="bj-meta">
              <div class="bj-sname"></div>
              <div class="bj-sstack"></div>
            </div>
          </div>
          <div class="bj-status" hidden></div>`;
      }
      const ref = box.children[i] || null;
      if (ref !== node) box.insertBefore(node, ref);
    });
  }

  for (const p of seats) {
    const node = box.querySelector(`[data-seat="${p.seat}"]`);
    if (node) updateSeat(node, p, state);
  }
  layoutArc([...box.children]);
}

/**
 * 真牌桌排布：庄家居台面中心，玩家沿下半圆弧线落座。
 * 半径按实测高度算，保证底部座位不压到庄家的手牌。
 */
function layoutArc(nodes) {
  const felt = el['bj-felt'];
  if (!felt || !nodes.length) return;
  const h = felt.clientHeight;
  const w = felt.clientWidth;
  if (!h || !w) return;

  const dealer = felt.querySelector('.bj-dealer');
  const dealerH = dealer ? dealer.offsetHeight : 90;
  if (dealer) dealer.style.top = `${((h * (h < 300 ? 0.34 : 0.4)) / h * 100).toFixed(2)}%`;
  const seatH = nodes[0].offsetHeight || 110;
  const halfSeat = seatH / 2;
  const halfDealer = dealerH / 2;

  // 庄家中心略偏上，给下方弧线留出座位高度
  const centerY = h * (h < 300 ? 0.34 : 0.4);
  const minRy = halfSeat + halfDealer + 8;
  const maxRy = Math.max(minRy, h - centerY - halfSeat - 6);
  const ry = Math.min(maxRy, Math.max(minRy, h * 0.4));
  const rx = w * 0.37;

  const n = nodes.length;
  const pad = 8;
  nodes.forEach((node, k) => {
    const u = n === 1 ? 0.5 : k / (n - 1);
    // 0.88π → 0.12π：从左到右扫过下半圆
    const th = Math.PI * (0.88 - 0.76 * u);
    const halfW = node.offsetWidth / 2;
    const halfH = node.offsetHeight / 2;
    // 分牌后座位变宽：先按弧线取点，再夹回台面内，避免压到边 rail
    let x = w * 0.5 + rx * Math.cos(th);
    let y = centerY + ry * Math.sin(th);
    const minX = Math.min(pad + halfW, w / 2);
    const maxX = Math.max(w - pad - halfW, w / 2);
    const minY = Math.min(pad + halfH, h / 2);
    const maxY = Math.max(h - pad - halfH, h / 2);
    x = Math.min(maxX, Math.max(minX, x));
    y = Math.min(maxY, Math.max(minY, y));
    node.style.left = `${((x / w) * 100).toFixed(2)}%`;
    node.style.top = `${((y / h) * 100).toFixed(2)}%`;
  });
}

function betChips(me, state) {
  const max = Math.min(state.maxBet, me.stack);
  const chips = QUICK_BETS.map((v) => {
    const disabled = v > max || v < state.minBet;
    const on = me.bet === v;
    return `<button type="button" class="bj-chip${on ? ' is-on' : ''}" data-bet="${v}" ${disabled ? 'disabled' : ''}>${fmt(v)}</button>`;
  });
  if (me.stack >= state.minBet) {
    const allVal = Math.min(max, me.stack);
    const on = me.bet === allVal && !QUICK_BETS.includes(allVal);
    chips.push(`<button type="button" class="bj-chip${on ? ' is-on' : ''}" data-bet="${allVal}" ${allVal < state.minBet ? 'disabled' : ''}>全下</button>`);
  }
  return chips.join('');
}

function actionsHtml(state, me) {
  const isDealerSeat = mode === 'host' || mode === 'solo';

  if (state.phase === 'betting') {
    if (isDealerSeat) {
      return (
        `<div class="bj-hint-bar">${state.canDeal ? '玩家已就位，可以发牌' : '等待玩家下注…'}</div>` +
        `<button type="button" class="bj-primary" data-act="deal" ${state.canDeal ? '' : 'disabled'}>开始发牌</button>`
      );
    }
    if (!me) return '<div class="bj-hint-bar">等待庄家同步…</div>';
    if (me.stack < state.minBet) {
      return (
        `<div class="bj-hint-bar">筹码不足最低下注 ${fmt(state.minBet)}</div>` +
        `<button type="button" class="bj-primary" data-act="rebuy">补码 ${fmt(state.startStack)}</button>`
      );
    }
    return (
      `<div class="bj-betbar">` +
      `<div class="bj-bet-head"><span>筹码 <b>${fmt(me.stack)}</b></span>` +
      (me.bet > 0 ? `<span class="bj-bet-done">已下注 <b>${fmt(me.bet)}</b></span>` : '<span>选筹码即下注</span>') +
      `</div><div class="bj-chip-row">${betChips(me, state)}</div></div>` +
      (me.bet > 0 ? '<button type="button" class="bj-ghost-sm" data-act="sitout">撤注观望</button>' : '')
    );
  }

  if (state.phase === 'insurance') {
    if (isDealerSeat) return '<div class="bj-hint-bar">等待玩家选择保险…</div>';
    if (!me) return '<div class="bj-hint-bar">等待庄家同步…</div>';
    if (!me.needsInsurance) return `<div class="bj-hint-bar">${me.insurance > 0 ? `已买保险 ${fmt(me.insurance)}` : '你选择不买保险'}</div>`;
    if (me.needsEvenMoney) {
      return (
        `<div class="bj-turnbar">你有黑杰克 — 庄家明牌 A</div><div class="bj-play-row">` +
        `<button type="button" class="bj-act is-dbl" data-act="even">拿赔 +${fmt(me.bet)}</button>` +
        `<button type="button" class="bj-act is-st" data-act="no-ins">拒绝</button></div>`
      );
    }
    const ins = Math.floor(me.bet / 2);
    return (
      `<div class="bj-turnbar">庄家明牌 A — 保险赔 2:1</div><div class="bj-play-row">` +
      `<button type="button" class="bj-act is-ins" data-act="ins">买保险 ${fmt(ins)}</button>` +
      `<button type="button" class="bj-act is-st" data-act="no-ins">不买</button></div>`
    );
  }

  if (state.phase === 'playing') {
    const turn = state.turnSeat;
    if (turn === mySeat && me) {
      const h = me.hands[me.activeHand];
      const multi = me.hands.length > 1;
      const totalTxt = h ? (h.bust ? '爆牌' : `${h.total} 点`) : '';
      return (
        `<div class="bj-turnbar">${multi ? `第 ${me.activeHand + 1}/${me.hands.length} 手 · ` : ''}你 <b>${totalTxt}</b></div>` +
        `<div class="bj-play-row">` +
        `<button type="button" class="bj-act is-hit" data-act="hit">要牌</button>` +
        `<button type="button" class="bj-act is-st" data-act="stand">停牌</button>` +
        `<button type="button" class="bj-act is-dbl" data-act="double" ${me.canDouble ? '' : 'disabled'}>加倍</button>` +
        `<button type="button" class="bj-act is-sp" data-act="split" ${me.canSplit ? '' : 'disabled'}>分牌</button>` +
        `</div>`
      );
    }
    const turnP = state.players.find((p) => p.seat === turn);
    const who = turnP ? (turnP.isHero ? '你' : turnP.name) : '';
    return `<div class="bj-hint-bar">${state.message || (who ? `等待 ${who}` : '…')}</div>`;
  }

  if (state.phase === 'dealer') {
    return `<div class="bj-hint-bar">${state.message || '庄家要牌中…'}</div>`;
  }

  if (state.phase === 'settle') {
    if (isDealerSeat) {
      return (
        `<div class="bj-hint-bar">${state.message || '本局结算'}</div>` +
        `<button type="button" class="bj-primary" data-act="next">下一局</button>`
      );
    }
    const broke = me && me.stack < state.minBet;
    return (
      `<div class="bj-hint-bar">等待庄家开下一局</div>` +
      (broke ? `<button type="button" class="bj-secondary" data-act="rebuy">补码 ${fmt(state.startStack)}</button>` : '')
    );
  }

  return '';
}

function renderActions(state) {
  const box = el['bj-actions'];
  if (!box) return;
  const me = state.players.find((p) => p.seat === mySeat);
  const sig = [
    mode,
    state.phase,
    state.turnSeat,
    state.handNo,
    state.canDeal,
    me
      ? [
          me.bet,
          me.stack,
          me.insurance,
          me.insuranceDone,
          me.canDouble,
          me.canSplit,
          me.activeHand,
          me.hands.length,
          me.hands.map((h) => `${h.total}:${h.done}:${h.bet}`).join('/'),
        ].join(',')
      : 'x',
  ].join('|');
  if (sig === actionsSig) return;
  actionsSig = sig;
  box.innerHTML = actionsHtml(state, me);
}

function render() {
  const state = currentState();
  if (!state) return;
  renderShoe(state);
  renderDealer(state);
  renderBanner(state);
  renderPlayers(state);
  renderLog(state);
  renderActions(state);
}

/* ── 交互 ─────────────────────────────────────────────── */

function bind() {
  el['bj-back'].addEventListener('click', () => closeView());
  el['bj-rules-btn'].addEventListener('click', () => {
    el['bj-rules'].hidden = false;
  });
  el['bj-rules-close'].addEventListener('click', () => {
    el['bj-rules'].hidden = true;
  });
  el['bj-rules'].addEventListener('click', (e) => {
    if (e.target === el['bj-rules']) el['bj-rules'].hidden = true;
  });

  el['bj-tab-solo'].addEventListener('click', () => switchTab('solo'));
  el['bj-tab-room'].addEventListener('click', () => switchTab('room'));
  el['bj-start-solo'].addEventListener('click', () => startSolo());
  el['bj-create'].addEventListener('click', () => createRoom());
  el['bj-join'].addEventListener('click', () => joinRoom());
  el['bj-code-input'].addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      joinRoom();
    }
  });

  el['bj-copy-invite'].addEventListener('click', async () => {
    const url = el['bj-invite-link'].value;
    try {
      await navigator.clipboard.writeText(url);
      showStatus('邀请链接已复制');
    } catch {
      el['bj-invite-link'].select();
      showStatus('请手动全选复制');
    }
  });

  el['bj-room-code'].addEventListener('click', async () => {
    if (!roomCode) return;
    const url = buildInvite(roomCode);
    try {
      await navigator.clipboard.writeText(url);
      toast('邀请链接已复制');
    } catch {
      window.prompt('复制这条邀请链接发给朋友：', url);
    }
  });

  window.addEventListener('resize', () => {
    if (!table && mode !== 'guest') return;
    const box = el['bj-players'];
    if (box && box.children.length) layoutArc([...box.children]);
  });

  el['bj-actions'].addEventListener('click', (e) => {
    const betBtn = e.target.closest('[data-bet]');
    if (betBtn && !betBtn.disabled) {
      const amount = Number(betBtn.dataset.bet);
      if (Number.isFinite(amount)) send({ kind: 'bet', amount });
      return;
    }
    const btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    if (act === 'deal' || act === 'next' || act === 'rebuy' || act === 'sitout') {
      send({ kind: act === 'sitout' ? 'bet' : act, amount: act === 'sitout' ? 0 : undefined });
      return;
    }
    if (act === 'ins') send({ kind: 'insurance', take: true });
    else if (act === 'no-ins') send({ kind: 'insurance', take: false });
    else if (act === 'even') send({ kind: 'insurance', take: true });
    else if (act === 'hit' || act === 'stand' || act === 'double' || act === 'split') {
      send({ kind: 'act', value: act });
    }
  });
}

function buildAiCount() {
  const box = el['bj-ai-count'];
  if (!box) return;
  box.innerHTML = '';
  for (let n = 1; n <= 5; n++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'bj-chip' + (n === aiCount ? ' is-on' : '');
    b.textContent = `${n} 人`;
    b.addEventListener('click', () => {
      aiCount = n;
      buildAiCount();
    });
    box.appendChild(b);
  }
}

export function initBlackjack(context) {
  ctx = context;
  IDS.forEach((id) => {
    el[id] = document.getElementById(id);
  });
  bind();
  buildAiCount();
  return {
    open: openView,
    close: closeView,
    isOpen: () => visible,
  };
}
