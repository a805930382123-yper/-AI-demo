import type { PeerSample } from '../domain/types';

const jasmineTeaUnits = [6, 8, 9, 10, 11, 12, 12, 13, 14, 15, 16, 18];
const oolongTeaUnits = [15, 18, 20, 21, 23, 24, 24, 25, 27, 29, 30, 33];

export function createPeerSamples(): PeerSample[] {
  const sources = [
    { source: '彩华内部', sampleCount: 12, carryingCount: 7, salesOffset: 0, idOffset: 0 },
    { source: '外部参照', sampleCount: 8, carryingCount: 5, salesOffset: 7, idOffset: 12 },
  ] as const;

  return sources.flatMap(group => Array.from({ length: group.sampleCount }, (_, index): PeerSample => {
    const carries = index < group.carryingCount;
    const salesIndex = group.salesOffset + index;
    return {
      id: `PEER-${String(group.idOffset + index + 1).padStart(3, '0')}`,
      source: group.source,
      format: '社区便利店',
      region: '华东',
      size: '60–90㎡',
      products: {
        'SKU-006': { carries, weeklyUnits: carries ? jasmineTeaUnits[salesIndex] : null, quality: 'verified' },
        'SKU-009': { carries, weeklyUnits: carries ? oolongTeaUnits[salesIndex] : null, quality: 'verified' },
      },
    };
  }));
}
