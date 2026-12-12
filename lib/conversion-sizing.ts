import type { OptionRow } from '../domain/market';
import { positionLegEntry, type PositionAssetKind, type PositionLeg } from './positions';

export function sizeConversionByInvestment({ call, put, underlyingPrice, underlyingCostBasis, assetKind, executableVolume, budget, initialMarginPerContract = 0, callContracts = 1, putContracts = 1 }: {
  call: OptionRow;
  put: OptionRow;
  underlyingPrice: number;
  underlyingCostBasis?: number;
  assetKind: PositionAssetKind;
  executableVolume: number;
  budget: number;
  initialMarginPerContract?: number;
  callContracts?: number;
  putContracts?: number;
}) {
  const size = call.contractSize ?? 0;
  if (!Number.isSafeInteger(budget) || budget <= 0 || !Number.isSafeInteger(size) || size <= 0 ||
    put.contractSize !== size || call.type !== 'call' || put.type !== 'put' ||
    call.strikePrice !== put.strikePrice || !(underlyingPrice > 0) ||
    !(call.bid > 0) || !(put.ask > 0) || !Number.isFinite(executableVolume) ||
    !Number.isFinite(call.bidVolume) || !Number.isFinite(put.askVolume) ||
    (underlyingCostBasis !== undefined && (!Number.isFinite(underlyingCostBasis) || underlyingCostBasis < 0)) ||
    !Number.isFinite(initialMarginPerContract) || initialMarginPerContract < 0 ||
    !Number.isSafeInteger(callContracts) || callContracts < 1 ||
    !Number.isSafeInteger(putContracts) || putContracts < callContracts) return null;
  const capacity = Math.max(0, Math.floor(Math.min(
    executableVolume,
    call.bidVolume / callContracts,
    put.askVolume / putContracts,
  )));
  const optionLeg = (option: OptionRow, side: 'buy' | 'sell', quantity: number): PositionLeg => ({
    id: option.id, kind: option.type, side, ticker: option.ticker, quantity,
    contractSize: size, strike: option.strikePrice,
    entryPrice: side === 'buy' ? option.ask : option.bid,
    entryMode: 'auto', market: option.market, entryFee: 0,
    exerciseFee: 0, manualMark: null,
  });
  const at = (quantity: number) => {
    const callQuantity = quantity * callContracts;
    const putQuantity = quantity * putContracts;
    const underlying: PositionLeg = {
      id: call.underlyingInsCode, kind: 'stock', side: 'buy', ticker: call.underlying,
      quantity: callQuantity * size, contractSize: 1, strike: 0, entryPrice: underlyingPrice,
      entryMode: 'auto', market: call.market, entryFee: 0, exerciseFee: 0, manualMark: null,
    };
    const stockPayment = underlyingCostBasis === undefined
      ? positionLegEntry({ assetKind }, underlying).netAmount
      : underlyingCostBasis * underlying.quantity;
    const putPayment = positionLegEntry({ assetKind }, optionLeg(put, 'buy', putQuantity)).netAmount;
    const callProceeds = positionLegEntry({ assetKind }, optionLeg(call, 'sell', callQuantity)).netAmount;
    return { quantity, callQuantity, putQuantity, underlyingUnits: callQuantity * size,
      initialMargin: initialMarginPerContract * callQuantity,
      totalInvestment: stockPayment + putPayment - callProceeds + initialMarginPerContract * callQuantity };
  };
  const oneContractInvestment = at(1).totalInvestment;
  if (!(oneContractInvestment > 0) || !Number.isFinite(oneContractInvestment)) return null;
  let low = 0;
  let high = capacity;
  while (low < high) {
    const middle = low + Math.ceil((high - low) / 2);
    if (at(middle).totalInvestment <= budget) low = middle;
    else high = middle - 1;
  }
  return { ...at(low), capacity, oneContractInvestment,
    remainingBudget: budget - at(low).totalInvestment, contractSize: size };
}
