import type { BusinessState } from '../domain/types';
import { createInitialOrders, scheduleInitialReceipts } from './orders';
import { createPeerSamples } from './peers';
import { createProducts } from './products';
import { createResources } from './resources';
import { createStores } from './stores';
import { BASELINE_TIME } from './time';

export { BASELINE_TIME } from './time';

export function createBaseline(): BusinessState {
  const products = createProducts();
  const orders = createInitialOrders(products);
  return {
    schemaVersion: 2,
    revision: 0,
    products,
    stores: createStores(products, orders),
    peerSamples: createPeerSamples(),
    resources: createResources(Object.values(products).map(product => product.id)),
    plans: [],
    events: [],
    commandIds: [],
    clock: {
      now: BASELINE_TIME,
      scenarioId: 'baseline',
      seedVersion: 1,
      pendingEvents: scheduleInitialReceipts(orders),
      processedEventIds: [],
    },
  };
}
