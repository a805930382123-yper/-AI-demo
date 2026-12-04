import type { Location, StoreId, StoreLedger } from '../domain/types';

const template: Omit<Location, 'storeId'>[] = [
  { locationId: 'LOC-001', name: '常温饮料区', type: 'display' },
  { locationId: 'LOC-002', name: '零食区', type: 'display' },
  { locationId: 'LOC-003', name: '冷柜区', type: 'display' },
  { locationId: 'LOC-004', name: '食品区', type: 'display' },
  { locationId: 'LOC-005', name: '后仓', type: 'backroom' },
];

export const sampleLocations = (storeId: StoreId): Location[] => template.map(location => ({ ...location, storeId }));

export const locationOptions = (ledger: StoreLedger) => [...ledger.locations, ...sampleLocations(ledger.store.storeId)
  .filter(location => !ledger.locations.some(row => row.locationId === location.locationId))];
