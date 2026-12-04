import type { BusinessEvent, SimulationClock } from './events';
import type { PeerSample, PlatformPlan, PlatformResource, Product, SeasonalForecast, StoreLedger } from './types';

export interface BusinessState {
  clock: SimulationClock;
  stores: StoreLedger[];
  products: Product[];
  peerSamples: PeerSample[];
  resources: PlatformResource[];
  plans: PlatformPlan[];
  seasonalForecasts: SeasonalForecast[];
  events: BusinessEvent[];
}
