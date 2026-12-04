import type { BusinessState } from './businessState';
import type { PlatformResource, Product, SkuId, StoreLedger } from './types';

export function peerBenchmark(state: Pick<BusinessState, 'peerSamples'>, skuId: SkuId, format: string) {
  const comparable = state.peerSamples.filter(row => row.format === format);
  const operated = comparable.flatMap(row => row.observations.flatMap(observation =>
    observation.skuId === skuId && observation.operated && observation.quality === 'effective' && observation.weeklyUnits !== null
      ? [{ sampleId: row.sampleId, units: observation.weeklyUnits }] : [])).sort((a, b) => a.units - b.units);
  const count = operated.length;
  const median = count ? (operated[Math.floor((count - 1) / 2)].units + operated[Math.floor(count / 2)].units) / 2 : null;
  return { total: comparable.length, operated, median };
}

export function trialInputs(state: Pick<BusinessState, 'clock' | 'peerSamples'>, ledger: StoreLedger, product: Product, resource: PlatformResource) {
  const { skuId } = product;
  const signals = ledger.demandSignals.filter(row => row.confirmed && row.categoryId === product.categoryId &&
    (row.skuId === skuId || (!row.skuId && !resource.requiresSkuDemand)));
  const benchmark = peerBenchmark(state, skuId, ledger.store.format);
  const memory = ledger.memories.filter(row => row.status === 'active' && row.scope === 'first_trial' && row.key === 'max_packs' &&
    (row.expiresAt === undefined || row.expiresAt > state.clock.now) && typeof row.value === 'number' && Number.isSafeInteger(row.value) && row.value >= 0)
    .sort((a, b) => b.priority - a.priority || b.version - a.version)[0];
  const constraint = ledger.store.constraints;
  const capacity = constraint.trialCapacityBySku?.[skuId] ?? constraint.trialCapacity;
  const budget = constraint.trialBudgetCentsBySku?.[skuId] ?? constraint.trialBudgetCents;
  const packCostCents = resource.packPriceCents ?? product.packCostCents;
  const maxPacks = Math.min(budget === null ? 0 : Math.floor(budget / packCostCents), capacity === null ? 0 : Math.floor(capacity / product.packSize),
    typeof memory?.value === 'number' ? memory.value : Infinity);
  return { signals, benchmark, memory, capacity, budget, packCostCents, maxPacks };
}
