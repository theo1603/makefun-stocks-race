# makefun-stocks-race

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/theo1603/makefun-stocks-race/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/theo1603/makefun-stocks-race/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

Ladderlock: a dip-ladder swing bot that trades NVDAX, QQQX, SPYX and TSLAX on 1-minute bars. It ladders into each asset in 8 slices over the first 240 bars (35% of equity in each single name, 15% in each ETF), sells a whole position at +2% over cost, buys the dip back 1.5% under the exit price, trails the peak once +1% in profit, and hard-stops any position at -3% under cost. On the frozen dev window it made +$13.78 net PnL over 35 trades with 0.58% max drawdown.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
