import type { BusinessEvent, SimulationClock } from './events';
import type { PeerSample, PlatformPlan, PlatformResource, Product, StoreLedger } from './types';

export interface BusinessState {
  clock: SimulationClock;
  stores: StoreLedger[];
  products: Product[];
  peerSamples: PeerSample[];
  resources: PlatformResource[];
  plans: PlatformPlan[];
  events: BusinessEvent[];
}
