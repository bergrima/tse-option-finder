type ConversionPayoff = {
  strike: number;
  totalEntryCost: number;
  coveredUnits: number;
  extraPutUnits: number;
  underlyingBuyFeeRate: number;
  settlementFeeRate: number;
};

export function conversionPayoffAt(config: ConversionPayoff, price: number, afterStrike = false) {
  const coveredExerciseValue = config.coveredUnits * config.strike * (1 - config.settlementFeeRate);
  if (price > config.strike || (afterStrike && price === config.strike)) {
    return coveredExerciseValue - config.totalEntryCost;
  }
  const coveredValue = price === config.strike
    ? config.coveredUnits * price
    : Math.max(config.coveredUnits * price, coveredExerciseValue);
  const extraPutExerciseValue = config.extraPutUnits * Math.max(
    0,
    config.strike * (1 - config.settlementFeeRate) - price * (1 + config.underlyingBuyFeeRate),
  );
  return coveredValue + extraPutExerciseValue - config.totalEntryCost;
}
