import { addDays, businessDate } from './time';
import type { BusinessState, DemandWindow, SkuId, StoreId, Weather } from './types';

const festivalStart = '2026-10-01';
const forecastFactors: Record<Weather, number> = { normal: 1.2, heat: 1.4, rain: 1 };

export function seasonalRate(units: number, weather: Weather): number {
  return Math.round(units * forecastFactors[weather]);
}

export function seasonalDemandWindows(state: BusinessState, storeId: StoreId, skuId: SkuId, dailyDemand: number | null): DemandWindow[] {
  const data = state.stores[storeId];
  if (!dailyDemand || !data?.assortment.some(item => item.skuId === skuId && item.status === 'active')) return [];
  const today = businessDate(state.clock.now);
  const resource = state.resources.find(item => item.type === 'seasonal' && item.skuIds.includes(skuId) &&
    item.startsOn && item.startsOn <= today && item.endsOn && item.endsOn >= festivalStart && item.endsOn >= today);
  if (!resource?.endsOn) return [];
  const duringFestival: DemandWindow = {
    skuId, source: 'seasonal', from: today > festivalStart ? today : festivalStart,
    to: resource.endsOn, unitsPerDay: seasonalRate(dailyDemand, state.clock.weather ?? 'normal'),
  };
  if (today >= festivalStart) return [duringFestival];
  const eve = businessDate(addDays(`${festivalStart}T00:00:00+08:00`, -1));
  return [{ skuId, source: 'daily', from: today, to: eve, unitsPerDay: dailyDemand }, duringFestival];
}
