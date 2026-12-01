/** Scenario definitions for game modes. Dates refer to the start week. */
import type { GameMode, PortfolioLimits, SimulationConfig } from '@tradingsim/engine';

export interface Scenario {
  id: string;
  name: string;
  dataset: 'historical' | 'synthetic';
  mode: GameMode;
  startDate: string;
  duration: string;
  objective: string;
  description: string;
  limits?: PortfolioLimits;
  config?: Partial<SimulationConfig>;
  lesson?: number;
}

export const SCENARIOS: Scenario[] = [
  { id: 'hist-dotcom', name: 'Dot-com bust', dataset: 'historical', mode: 'crisis', startDate: '2000-03-06', duration: '3y', objective: 'Finish the period without a drawdown deeper than 35 %.', description: 'Technology valuations at extreme levels as the period begins.', limits: { maxDrawdown: 0.35 } },
  { id: 'hist-gfc', name: '2008 financial crisis', dataset: 'historical', mode: 'crisis', startDate: '2007-10-01', duration: '3y', objective: 'Survive without a drawdown deeper than 35 %.', description: 'Credit markets are under strain and stocks are near record highs.', limits: { maxDrawdown: 0.35 } },
  { id: 'hist-covid', name: '2020 pandemic shock', dataset: 'historical', mode: 'crisis', startDate: '2020-01-06', duration: '1y', objective: 'Survive without a drawdown deeper than 30 %.', description: 'Markets begin the year near highs; news of a new virus is emerging.', limits: { maxDrawdown: 0.3 } },
  { id: 'hist-2022', name: '2022 inflation and rate shock', dataset: 'historical', mode: 'crisis', startDate: '2022-01-03', duration: '1y', objective: 'Keep the drawdown under 25 % while inflation and rates rise.', description: 'Inflation is the highest in decades and the Fed is expected to raise rates.', limits: { maxDrawdown: 0.25 } },
  { id: 'hist-pm-balanced', name: 'Balanced mandate (2010s)', dataset: 'historical', mode: 'portfolio_manager', startDate: '2012-01-02', duration: '3y', objective: 'Beat the 60/40 benchmark while respecting the mandate limits.', description: 'You manage a diversified mandate with position and cash limits.', limits: { maxPositionWeight: 0.15, maxGrossLeverage: 1, minCashWeight: 0.02 } },
  { id: 'syn-boom-bust', name: 'Training: boom and bust', dataset: 'synthetic', mode: 'crisis', startDate: '2003-01-06', duration: '3y', objective: 'Avoid a drawdown deeper than 35 % through a sector bubble and its aftermath.', description: 'Fictional market: technology shares are rallying strongly.', limits: { maxDrawdown: 0.35 } },
  { id: 'syn-credit', name: 'Training: credit crisis', dataset: 'synthetic', mode: 'crisis', startDate: '2007-09-03', duration: '3y', objective: 'Avoid a drawdown deeper than 35 %.', description: 'Fictional market: credit is growing quickly and banks are profitable.', limits: { maxDrawdown: 0.35 } },
  { id: 'syn-inflation', name: 'Training: inflation surge', dataset: 'synthetic', mode: 'portfolio_manager', startDate: '2011-10-03', duration: '3y', objective: 'Outperform the 60/40 benchmark within the mandate limits.', description: 'Fictional market: inflation starts to rise after years of low rates.', limits: { maxPositionWeight: 0.2, maxGrossLeverage: 1, minCashWeight: 0.02 } },
  // Beginner academy: progressively introduced products (synthetic market, dates shown relative).
  { id: 'academy-1', name: 'Academy 1: Buying your first shares', dataset: 'synthetic', mode: 'academy', lesson: 1, startDate: '2005-01-03', duration: '3m', objective: 'Place market and limit orders, then read your weekly review.', description: 'Stocks and ETFs only, cash account, no costs.', config: { realism: 'simplified', commission: 'zero', allowFractional: true, instrumentKinds: ['stock', 'etf'] } },
  { id: 'academy-2', name: 'Academy 2: Diversification and funds', dataset: 'synthetic', mode: 'academy', lesson: 2, startDate: '2002-01-07', duration: '1y', objective: 'Build a diversified portfolio with funds, bonds and a money-market fund.', description: 'Adds mutual funds, bond ETFs and the money-market fund.', config: { realism: 'simplified', commission: 'zero', allowFractional: true, instrumentKinds: ['stock', 'etf', 'mutual_fund', 'money_market'] } },
  { id: 'academy-3', name: 'Academy 3: Costs, stops and gaps', dataset: 'synthetic', mode: 'academy', lesson: 3, startDate: '2004-01-05', duration: '6m', objective: 'Use stop and limit orders through a volatile period with realistic costs.', description: 'Standard costs: spreads, slippage, commissions.', config: { realism: 'standard', commission: 'flat' } },
  { id: 'academy-4', name: 'Academy 4: Margin and short selling', dataset: 'synthetic', mode: 'academy', lesson: 4, startDate: '2008-03-03', duration: '6m', objective: 'Explore leverage and short selling — and margin calls — in a falling market.', description: 'Margin account with shorting (2× maximum leverage).', config: { accountType: 'margin', allowShort: true, maxLeverage: 2 } },
  { id: 'academy-5', name: 'Academy 5: Options basics', dataset: 'synthetic', mode: 'academy', lesson: 5, startDate: '2010-01-04', duration: '6m', objective: 'Try covered calls, protective puts and a defined-risk spread.', description: 'Model-priced options (level 3) in a margin account.', config: { accountType: 'margin', allowShort: true, maxLeverage: 2, optionsLevel: 3, instrumentKinds: ['stock', 'etf', 'mutual_fund', 'money_market', 'option'] } },
  // Competitive challenge: identical rules for everyone (fixed start, costs and seed-free rules).
  { id: 'challenge-syn-2006', name: 'Challenge: training market 2006–2008', dataset: 'synthetic', mode: 'challenge', startDate: '2006-01-02', duration: '3y', objective: 'Highest risk-adjusted return. Logs with identical rules can be ranked.', description: 'Standard preset; everyone starts on the same date with $10,000.', config: { realism: 'standard', commission: 'flat', accountType: 'cash' } },
  { id: 'challenge-hist-2015', name: 'Challenge: 2015–2017', dataset: 'historical', mode: 'challenge', startDate: '2015-01-05', duration: '3y', objective: 'Highest risk-adjusted return. Logs with identical rules can be ranked.', description: 'Standard preset; everyone starts on the same date with $10,000.', config: { realism: 'standard', commission: 'era', accountType: 'cash' } },
];

export function scenarioById(id: string): Scenario | undefined {
  return SCENARIOS.find((s) => s.id === id);
}
