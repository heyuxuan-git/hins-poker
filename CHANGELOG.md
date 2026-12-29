# Changelog

All notable changes to **hin's poker**.

## v8.5 — 2026-12-14

### Added
- **21 点（澳门娱乐场规则）** mini-game, entered from a new pill button on the home dock
  (above 开始游戏); opens as an in-page view, back button returns to the lobby
- Macau rules engine (`js/blackjack/engine.js`): 6-deck shoe with ~75% cut, dealer
  stands on all 17s including soft 17, blackjack pays 3:2, insurance 2:1 with
  even-money offer, double on any two cards and after split, split up to four hands,
  split aces get one card only, no surrender, peek on dealer A/10
- Solo table (1–5 AI players using basic strategy) and cross-device room play:
  host sits as the banker/dealer, friends join as players from the invite link
  (`#room=CODE&game=bj`) or room code; host streams per-seat state over the
  existing WebSocket relay
- Room protocol now carries a `game` field so a 21 点 invite cannot be joined from
  the hold'em lobby (and vice versa)
- Rules sheet listing the Macau house rules in-app

### Changed
- Blackjack table now laid out like a real table: oval felt with wooden rail, the dealer
  sits at the centre, and players take their seats along the lower semicircle (positions
  computed from the measured dealer/seat heights, re-flowed on resize). Split hands get
  a compact card size and are clamped inside the rail so they never spill off the felt

### Fixed
- Blackjack overlay respected `[hidden]` (previously the felt layer could cover the lobby)
- Dealer hole-card container lays out as a row; table fits short viewports without
  clipping player hands
- Toast starts hidden on the blackjack table

## v8.4 — 2026-11-25

### Fixed
- Remove dark oval table chrome restored by later `!important` rules (full-bleed green felt only)
- Desktop tools stay inside viewport
- Toast fully visible below tools, dark pill on felt

## v8.3 — 2026-11-25

### Fixed (desktop / landscape)
- Tools row no longer overflows viewport; room-meta hidden (blinds on felt)
- Action timer: compact dark pill (not full-width white bar)
- Bottom dock unified: timer + quick + slider + pill buttons centered
- Pot / empty board slots contrast on green felt
- Seat plates light text on dark glass; status pills colored
- Seat ring and board size tuned for wide screens

## v8.2 — 2026-11-25

### Changed
- System status bar band matches Macau felt green (`#046a38`)
- Game top bar solid green under translucent status bar; tools stay transparent
- theme-color defaults to felt green

## v8.1 — 2026-11-25

### Changed
- Top title + tools bars: no white fill/border (transparent over felt)
- Tool chips: dark glass for contrast
- Action dock: remove white top hairline; dark gradient instead of white glass

## v8.0 — 2026-11-25

### Changed
- Quick-raise chips: all always clickable (bet sizing convenience)
- Countdown: black fan ON avatar, clockwise from 12 o'clock, linear shrink
- Table watermark → `hin's hold'em 0.5bb/1bb`
- Version badge v8.0

## v7.16 — 2026-11-25

### Fixed
- Quick-raise: first of each amount clickable again (was disabling all dups including first)
- Explicit pointer-events on quick buttons / action bar
- Countdown: outer ring on top of avatar, clockwise linear shrink, no clip

## v7.15 — 2026-11-25

### Changed
- Pie countdown as ring behind avatar (clockwise, linear; letter stays readable)
- Action dock shorter (auto height, max 34vh) — more felt for the table
- Coach tip floats semi-transparent above the dock
- Four action buttons → pill shape, same colors, more compact

## v7.14 — 2026-11-25

### Fixed
- Coach tip moved into action dock (no longer covers pot / bottom seats)
- Bottom seats clear of fixed dock (`bottom: dock + 14px`)
- Dock keeps fixed height but glass fades at top (less empty slab)
- Quick-raise: show all labels; duplicate amounts disabled not hidden

## v7.13 — 2026-11-25

### Changed
- Larger letter avatars (54px) on mobile portrait; gray bg + white initial
- Turn countdown: gold ring on current seat + black pie wedge inside avatar shrinks over time
- Hide old bottom numeric timer bar (avatar pie is the countdown)

## v7.12 — 2026-11-25

### Changed
- Action dock fixed height (waiting vs raise never changes glass height)
- Toast auto-hides after ~4s
- Multiplayer errors explain start-lobby.sh / ?ws=; invite copy stresses full link
- Room full / not found messages clarified

## v7.11 — 2026-11-25

### Fixed
- Toast back at top under tools (not mid-table / bottom)
- Top seats positioned below toast via calc (no card overlap)
- Re-lock portrait overlay: app/stage/table absolute full-viewport; action-bar height cannot squash table or bounce page

## v7.10 — 2026-11-25

### Changed
- Rollback v7.9 overcrowded seats / mid-table toast
- Toast fixed above action dock (clear of board and all seats)
- Calmer seat scale; tools stay centered without 记录
- Keep: board dims on win reveal

## v7.9 — 2026-11-25

### Changed
- Toast sits below top seats (no longer covers 老/林 cards)
- Tools row: remove 记录; remaining buttons centered
- Larger seats/avatars/plates with separated positions (no overlap)
- Hand-over: community board dims so winner five cards stand out

## v7.8 — 2026-11-25

### Fixed
- iOS home-screen PWA: force `<html>`/`body` green under translucent status bar (no white fallback)
- Re-apply status bar chrome on lobby↔game switch

## v7.7 — 2026-11-25

### Changed
- Immersive status bar: dynamic `theme-color` (lobby light / game Macau green)
- `black-translucent` + safe-area strip paints notch area to match screen
- Manifest theme/background aligned with lobby & felt

## v7.6 — 2026-11-25

### Fixed
- Solo mode no longer shows 创建/加入 (`[hidden]` was beaten by `display:grid`)
- Letter avatars: optical vertical center for CJK initials

## v7.5 — 2026-11-25

### Changed
- Lobby → single-screen game home (no scroll, no marketing copy)
- Bottom dock: current mode + primary CTA (开始游戏 / 创建·加入)
- Mode tabs 单机 / 房间; compact name, avatar, optional room code

## v7.4 — 2026-11-25

### Changed
- Mobile chrome: top title + tools + bottom action dock use frosted glass (semi-transparent blur)
- Table is full-viewport under the glass; action-bar height no longer squashes/jumps the felt
- Seats/toast/coach repositioned into the glass-safe band

## v7.3 — 2026-11-25

### Fixed
- Call then stuck on dead “过牌” button (engine advanced before UI; timeout skipped street-end)
- `doAction` re-renders from live game snapshot, not stale `lastState`
- Double-scheduled street advance / betting loop guarded by timers
- Auto-timeout uses the same completion rules as `actHero`
- Regression: `js/call-check.test.mjs`

## v7.2 — 2026-11-25

### Changed
- Felt palette → Macau casino green (`#046a38` / deep `#024a28` / glow `#0a7f4a`)

## v7.1 — 2026-11-25

### Changed
- Remove dealer well cutout from table top
- Opening/status toast sits at top-center (former dealer slot)
- Top seats nudged down to clear the toast pill

## v7.0 — 2026-11-25

### Changed
- Mobile portrait: table fills full stage height (no empty felt letterbox)
- Seats spread around full-height felt; board/pot centered
- Tools row above table; room-meta blinds hidden (shown on felt)
- Toast/coach as compact overlays on felt
- Tighter action bar; hide raise slider when not hero turn
- Larger board cards and action buttons on tall phones

## v6.9 — 2026-11-24

### Changed
- Letter avatars (Apple Contacts style): circle + name initial; no seat/dealer PNG
- Avatar fill: gray background + white initial (all seats)
- Lobby avatar picker → gray letter swatches
- Dealer badge is CSS letter “D” (no dealer.png)
- Felt polish: current-player amber ring, readable plate/toast/coach/win banner
- Lobby copy: 竖屏牌桌 · 底部操作
- Cache bust `?v=gray` for avatar color fix

## v6.8 — 2026-11-24

### Changed
- Game stage: full-bleed deep casino felt (no oval table/rail); lobby stays light
- Action buttons: large circular fold red / call blue / raise amber
- Quick raises: short chips 1/3 · 1/2 · 2/3 · 底池 · 全下
- Seat action status pills (弃牌 / 跟注 / 加注 / ALL IN / 思考中)
- Live hand-strength tag under plate (pair preflop; made hands postflop)
- Table blinds/hand number as semi-transparent felt overlay
- Cache bust `?v=v6.8`

## v6.7 — 2026-09-28

### Changed
- Mobile portrait: top tools strip → centered table → bottom action bar
- Document-flow layout (no overlapping float panels)
- Safe-area padding for notches; compact seat/table for readability
- Dealer button pinned top-center of table on mobile portrait
- Service worker: navigations are network-first; static assets cache-first
- Cache bust `?v=v6.7.2` so stale CSS/JS cannot stick after deploy

## v6.6 — 2026-09-28

### Changed
- Design tokens: 8px grid (16/24/32/40/48), radius 8–12px, light shadows
- Shell UI desaturated; no neon outlines; accent used for data/state only
- Turn indicator: state plate + soft avatar ring (no neon glow)
- Matte lobby, buttons, plates, timer, toast, action log
- Felt/cards remain controlled exceptions for readability

## v6.5 — 2026-09-28

### Added
- Raise button label follows slider as `加注 xx bb`
- Quick raises: 半池 / 全底池 / +3bb
- Action timer visible while opponents act
- Polished game homepage lobby
- Desktop centered table + bottom-center actions

### Fixed
- Raise uses chip target after drag (no more default amount)
- Opponent-turn countdown display

## v5.1 — 2026-09-28

### Added
- PWA installable (manifest + service worker + icons)
- White flat UI, mobile-first
- Game layout: table left, action controls right (all orientations)

## v4.0 — 2026-09-16

### Added
- Online status dots on human seats in multiplayer
- Host-leave / room-closed message returns guests to lobby
- Rebuy (补码) when busted between hands
- Mute toggle for all table SFX
- Rebuy tests (`rebuy.test.mjs`)

### Changed
- Victory banner / best-five panel more polished
- Desktop side-seat spacing slightly widened
- Lobby hides machine-local WS on public pages; advanced server field collapsed
- Action buttons expose aria-labels

## v3.5 — 2026-09-16

### Added
- Mute toggle, rebuy, disconnect auto-fold, safer lobby WS defaults

## v3.4 — 2026-09-15

### Added
- 30s action timer (auto check/fold)
- Quick raise presets (½ pot, ⅔ pot, pot, +3bb, +4bb)
- Chip amounts displayed as xbb (including blinds)

## v2.2 — 2026-09-15

### Added
- Phone portrait layout: vertical racetrack (semicircles top/bottom), dealer on the left, hero bottom-center, one top / two per side
- Winner's best five cards shown as small playing cards after showdown

## v2.1 — 2026-09-15

### Changed
- Slower, more elegant hole-card cascade and community-card reveals
- Longer AI thinking windows (about 1.4–2.6s) before each action
- AI strategy reworked: less random all-in, more personality-driven lines
  - tight / balanced / aggressive / maniac profiles
  - pot-odds calls, draw semi-bluffs, timed pure bluffs, thin value raises
  - avoids converting bluffs into suicide jams

### Docs
- Add this changelog and GitHub Releases history

## v2.0 — 2026-09-15

### Added
- Character portrait avatars for all six seats
- Dealer well with female dealer portrait
- Chip-stack icons beside each player's bet amount
- Wider soft padded table rail
- Deal / flop / turn / river card animations
- Neon yellow ring on the player whose turn it is

### Fixed
- Cards no longer deal to the same seat multiple times after players bust

## v1.0 — 2026-09-14

### Added
- Initial hin's poker release
- Racetrack table (straight top/bottom, semicircular ends)
- 6-max NLHE vs five AI opponents
- Manual raise input + slider
- GitHub Pages deployment
