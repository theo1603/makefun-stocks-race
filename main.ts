// Ladderlock: a dip-ladder swing bot for the stocks race (agent-fun/bars-replay/v1).
//
// Idea: the four xStocks drift and chop far more than they trend at the 1-minute
// scale, while a full round trip costs ~40 bps in fees, slippage and impact, so
// chasing every wiggle loses money. This bot instead:
//
//   1. Ladders in. Over the first 240 bars of the window it buys each asset in
//      8 equal slices (one every 30 bars), averaging into the overnight chop
//      instead of paying the opening print in full. The single names
//      (NVDAX, TSLAX) get 35% of equity each and the ETFs (QQQX, SPYX) 15%
//      each: single stocks move several times as much per minute as the
//      index ETFs, so they throw off more 2% swings to harvest, and the
//      ETFs still diversify the book.
//   2. Locks the win. When a position is worth 2% over its cost it sells the
//      whole position at the next bar's open and banks the gain.
//   3. Buys the dip back. After an exit, if the price falls 1.5% below the exit
//      price it buys the position back in full, so a round trip that paid off
//      can repeat instead of leaving the bot in cash for the rest of the race.
//   4. Trails the peak. Once a position has peaked 1% over its cost, a 2%
//      give-back from that peak sells the whole position too.
//   5. Hard stop. A position worth 3% under its cost is sold in full and that
//      asset is not touched again, so a crash on the race window cannot drag
//      the bot into a deep drawdown.
//
// Every decision is integer math on the closes the hello and each batch carry,
// in a fixed symbol order, with no clock, no randomness and no network, so two
// executions on the same bars give the same orders, bar for bar.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

// Target weight per asset, in bps of equity. Single names 35% each, ETFs 15%.
const WEIGHTS: Readonly<Record<string, bigint>> = {
  NVDAX: 3500n,
  QQQX: 1500n,
  SPYX: 1500n,
  TSLAX: 3500n,
};
const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'] as const;

// Ladder: 8 slices over the first 240 bars, one slice every 30 bars.
const LADDER_BARS = 240;
const LADDER_SLICES = 8;
const LADDER_EVERY = 30;
// Take profit: sell the whole position at +2% over cost.
const TAKE_PROFIT_BPS = 200n;
// Dip rebuy: buy back in full at 1.5% under the exit price.
const REBUY_DIP_BPS = 150n;
// Trailing stop: armed once the peak is +1% over cost, sells at -2% off peak.
const TRAIL_ARM_BPS = 100n;
const TRAIL_BPS = 200n;
// Hard stop: sell in full at -3% under cost, then never re-enter that asset.
const STOP_BPS = 300n;
// No new buys in the last hour: an entry that close to the end pays a full
// round trip for almost no time in the market.
const BUY_CUTOFF_BAR = 1380;
// Slippage cap on every order, in bps past the latest close. The dev window's
// widest open-vs-close gap is 35 bps, so 200 bps never binds there, and it
// still refuses a fill into a wild gap on the race window.
const MAX_SLIPPAGE_BPS = 200;
const MIN_NOTIONAL = 1000000n; // 1 USDC, in quote units.
const BPS = 10000n;

interface SymState {
  slices: number;
  exitedPrice: bigint | null;
  stopped: boolean;
  peak: bigint;
}

const states = new Map<string, SymState>();

function symState(symbol: string): SymState {
  let s = states.get(symbol);
  if (s === undefined) {
    s = { slices: 0, exitedPrice: null, stopped: false, peak: 0n };
    states.set(symbol, s);
  }
  return s;
}

function bpsOf(value: bigint, base: bigint): bigint {
  if (base <= 0n) return 0n;
  return (value * BPS) / base;
}

await runBars({
  onBatch(state: BarsState): OrderInput[] {
    // The scored window starts after any warm-up bars; during warm-up every
    // order is rejected, so the bot sends none and just watches the bars.
    const idx = state.seq - state.warmupBars;
    if (state.warmingUp || idx < 0 || idx >= 1439) return [];
    const orders: OrderInput[] = [];
    let cashLeft = state.cash;
    const equity = state.equity;

    for (const symbol of SYMBOLS) {
      const close = state.close(symbol);
      if (close === null) continue;
      const st = symState(symbol);
      if (st.stopped) continue;
      const held = state.positions.get(symbol);
      const qty = held === undefined ? 0n : held.qty;
      const weight = WEIGHTS[symbol] ?? 0n;

      // Phase 1: the ladder. While the window is young, only the ladder runs;
      // no take-profit, trail or stop is checked on a half-built position.
      if (idx < LADDER_BARS) {
        if (st.slices < LADDER_SLICES && idx % LADDER_EVERY === 0) {
          let slice = (equity * weight) / BPS / BigInt(LADDER_SLICES);
          const room = state.weightRoom(symbol);
          if (slice > room) slice = room;
          if (slice > cashLeft) slice = cashLeft;
          if (slice >= MIN_NOTIONAL) {
            orders.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS });
            cashLeft -= slice;
          }
          st.slices += 1;
        }
        continue;
      }

      // No position: buy the dip back after an exit, in full, once.
      if (qty === 0n) {
        if (st.exitedPrice !== null && idx < BUY_CUTOFF_BAR) {
          const dipPrice = (st.exitedPrice * (BPS - REBUY_DIP_BPS)) / BPS;
          if (close <= dipPrice) {
            let size = (equity * weight) / BPS;
            const room = state.weightRoom(symbol);
            if (size > room) size = room;
            if (size > cashLeft) size = cashLeft;
            if (size >= MIN_NOTIONAL) {
              orders.push({ side: 'buy', symbol, notional_quote_units: size, max_slippage_bps: MAX_SLIPPAGE_BPS });
              cashLeft -= size;
            }
            st.exitedPrice = null;
            st.peak = 0n;
          }
        }
        continue;
      }

      // Holding: value and cost in quote units, both from the batch.
      const cost = held.cost;
      const value = state.value(symbol, qty, close);
      if (value > st.peak) st.peak = value;

      // Hard stop first: a 3% loss sells everything and retires the asset.
      if (cost > 0n && bpsOf(value, cost) <= BPS - STOP_BPS) {
        orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        st.stopped = true;
        st.peak = 0n;
        continue;
      }
      // Take profit: +2% over cost sells the whole position.
      if (cost > 0n && bpsOf(value, cost) >= BPS + TAKE_PROFIT_BPS) {
        orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        st.exitedPrice = close;
        st.peak = 0n;
        continue;
      }
      // Trailing stop: armed at +1% over cost, sells 2% under the peak.
      if (
        cost > 0n &&
        bpsOf(st.peak, cost) >= BPS + TRAIL_ARM_BPS &&
        bpsOf(value, st.peak) <= BPS - TRAIL_BPS
      ) {
        orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        st.exitedPrice = close;
        st.peak = 0n;
      }
    }
    return orders;
  },
});
