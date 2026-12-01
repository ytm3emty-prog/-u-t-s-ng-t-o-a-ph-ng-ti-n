/**
 * A finite, perfect-information maturity subgame, NOT a global ABM equilibrium.
 * Investor offers original D or reduced Q, then studio pays or surrenders rights.
 * Payoffs use a shared collateral recovery forecast; no function here moves cash.
 * We enumerate pure normal-form Nash/SPE and select one SPE by backward induction.
 */
export function solveSettlementGame(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Game inputs must be an object.');
  const { cashCents, debtCents, retentionValueCents, recoveryEstimateCents, restructuringDiscount = 0.2 } = input;
  for (const [key, value] of Object.entries({ cashCents, debtCents, retentionValueCents, recoveryEstimateCents })) {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${key} must be a nonnegative integer number of cents.`);
  }
  if (debtCents < 1) throw new RangeError('debtCents must be positive.');
  if (!Number.isSafeInteger(cashCents + retentionValueCents)) throw new RangeError('Studio utility exceeds the safe integer range.');
  if (!Number.isFinite(restructuringDiscount) || restructuringDiscount < 0 || restructuringDiscount > 0.95) {
    throw new RangeError('restructuringDiscount must be in [0, 0.95].');
  }

  const prices = [
    { id: 'FULL', amountCents: debtCents },
    { id: 'REDUCED', amountCents: Math.max(1, Math.round(debtCents * (1 - restructuringDiscount))) },
  ];
  // A strategy specifies a feasible response even at the offer not actually made.
  const studioStrategies = [];
  for (const first of ['PAY', 'SURRENDER']) {
    for (const second of ['PAY', 'SURRENDER']) {
      const responses = [first, second];
      if (responses.some((action, row) => action === 'PAY' && cashCents < prices[row].amountCents)) continue;
      studioStrategies.push({ id: responses.join('_'), responses });
    }
  }
  const payoffMatrix = prices.map((price, row) => studioStrategies.map(strategy => {
    const pay = strategy.responses[row] === 'PAY';
    return {
      investorCents: pay ? price.amountCents : recoveryEstimateCents,
      studioUtilityCents: pay ? cashCents - price.amountCents + retentionValueCents : cashCents,
    };
  }));
  const bestStudioUtility = payoffMatrix.map(row => Math.max(...row.map(cell => cell.studioUtilityCents)));
  const profile = (investorIndex, studioIndex) => {
    const chosen = payoffMatrix[investorIndex][studioIndex];
    const investorGain = Math.max(0, ...payoffMatrix.map(row => row[studioIndex].investorCents - chosen.investorCents));
    const studioGain = Math.max(0, bestStudioUtility[investorIndex] - chosen.studioUtilityCents);
    const maxResponseRegretCents = Math.max(0, ...payoffMatrix.map((row, index) => bestStudioUtility[index] - row[studioIndex].studioUtilityCents));
    return {
      investorIndex, studioIndex,
      investorAction: prices[investorIndex].id,
      studioStrategy: studioStrategies[studioIndex].id,
      outcome: studioStrategies[studioIndex].responses[investorIndex],
      offerCents: prices[investorIndex].amountCents,
      investorPayoffCents: chosen.investorCents,
      studioPayoffCents: chosen.studioUtilityCents,
      maxDeviationGainCents: Math.max(investorGain, studioGain),
      maxResponseRegretCents,
      isSubgamePerfect: investorGain === 0 && studioGain === 0 && maxResponseRegretCents === 0,
    };
  };
  const pureNash = [];
  for (let row = 0; row < prices.length; row += 1) {
    for (let col = 0; col < studioStrategies.length; col += 1) {
      const candidate = profile(row, col);
      if (candidate.maxDeviationGainCents === 0) pureNash.push(candidate);
    }
  }
  const subgamePerfect = pureNash.filter(candidate => candidate.isSubgamePerfect);

  // Backward induction: pay on studio indifference, FULL on investor indifference.
  const responses = prices.map(price => cashCents >= price.amountCents && retentionValueCents >= price.amountCents ? 'PAY' : 'SURRENDER');
  const studioIndex = studioStrategies.findIndex(strategy => strategy.id === responses.join('_'));
  const investorIndex = payoffMatrix[1][studioIndex].investorCents > payoffMatrix[0][studioIndex].investorCents ? 1 : 0;
  const selected = profile(investorIndex, studioIndex);
  if (!selected.isSubgamePerfect) throw new Error('Backward induction did not produce a subgame-perfect equilibrium.');
  return {
    scope: 'LOCAL_COMPLETE_INFORMATION_SETTLEMENT',
    method: 'PURE_NASH_AND_BACKWARD_INDUCTION',
    inputs: { cashCents, debtCents, retentionValueCents, recoveryEstimateCents, restructuringDiscount },
    prices, studioStrategies, payoffMatrix, pureNash, subgamePerfect, selected,
    selectionRule: 'PAY on studio indifference; FULL on investor indifference; one pure SPE representative, not a uniqueness claim.',
  };
}
