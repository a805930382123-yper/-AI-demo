import type { BusinessState } from '../domain/businessState';
import { dayMs, simulationDay } from '../domain/dates.ts';
import type { PendingEvent } from '../domain/events';
import { isOpenOrder } from '../domain/fulfillment.ts';
import type { Order, StoreLedger } from '../domain/types';

export const waterHolidayScenario = 'water-holiday';

export function prepareWaterHoliday(state: BusinessState, ledger: StoreLedger): PendingEvent[] | string {
  const forecast = state.seasonalForecasts.find(row => row.storeId === ledger.store.storeId);
  if (!forecast) return '本店暂无日常与节日供货演示。';
  const { skuId, storeId } = forecast;
  const baseDate = simulationDay(Date.parse(forecast.days[0].date + 'T09:00:00+08:00') - 3 * dayMs);
  const start = Date.parse(baseDate + 'T09:00:00+08:00');
  const at = (day: number, hour: number) => start + day * dayMs + (hour - 9) * 3_600_000;
  if (state.clock.now < start || state.clock.now >= at(0, 15)) return '请在演示首日首次到货前安排这段事件。';
  if (state.clock.scenarioId === waterHolidayScenario) return '已安排这段模拟事件。';
  const kindFor = (order: Order) => ledger.carts.find(cart => cart.cartId === order.cartId)?.lines.find(line => line.skuId === skuId)?.demand;
  const orders = ledger.orders.filter(order => isOpenOrder(order) && order.lines.some(line => line.skuId === skuId));
  const daily = orders.find(order => kindFor(order)?.every(row => row.kind === 'daily'));
  const holiday = orders.find(order => kindFor(order)?.some(row => row.kind === 'holiday'));
  if (!daily || !holiday) return '请分别确认饮用水的日常订单与节日追加订单，再安排模拟事件。';

  const dailyCart = ledger.carts.find(cart => cart.cartId === daily.cartId)!;
  const dailyQuote = dailyCart.lines.find(line => line.skuId === skuId)!;
  const pack = dailyQuote.packSize;
  const dailyDemand = dailyQuote.demand.map(row => row.units);
  const eventId = (suffix: string) => `scheduled/${state.clock.seedVersion}/${storeId}/${skuId}/${suffix}`;
  const receipt = (suffix: string, day: number, hour: number, order: Order, maxUnits: number): PendingEvent => ({
    type: 'receipt', orderId: order.orderId, eventId: eventId(suffix), entityRefs: [order.orderId, skuId], storeId, skuId,
    dueAt: at(day, hour), maxUnits,
  });
  const sale = (day: number, hour: number, units: number): PendingEvent => ({
    type: 'sale', eventId: eventId('sale-' + day), entityRefs: [skuId], storeId, skuId, dueAt: at(day, hour), units,
  });
  return [
    receipt('daily-first', 0, 15, daily, pack * 2),
    sale(0, 17, dailyDemand[0] ?? 0),
    receipt('daily-rest', 1, 9, daily, dailyQuote.units),
    sale(1, 17, dailyDemand[1] ?? 0),
    sale(2, 10, dailyDemand[2] ?? 0),
    receipt('holiday', 2, 15, holiday, holiday.lines.find(line => line.skuId === skuId)!.units),
    ...forecast.days.map((day, i) => sale(i + 3, 17, day[ledger.weather])),
  ];
}
