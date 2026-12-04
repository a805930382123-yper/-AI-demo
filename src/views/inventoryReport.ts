import { readCount } from '../domain/quantity';
export { readCount } from '../domain/quantity';
import type { InventoryObservation, Location, LocationId, Product } from '../domain/types';

type CollectedObservation = Omit<InventoryObservation, 'observedAt' | 'confirmedAt'>;

function escapePattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractObservations(
  text: string, products: Product[], locations: Location[], source: CollectedObservation['source'],
  mainDisplay: (product: Product) => Location | undefined, allowedLocationId?: LocationId,
): { entries: CollectedObservation[]; unresolved: string[] } {
  const names = locations.map(location => location.name);
  const positionPattern = new RegExp([...names.sort((a, b) => b.length - a.length).map(escapePattern), '有效总库存|总库存|总量|货架上?|架上|仓库里?|后仓里?'].join('|'), 'gu');
  const entries = new Map<string, CollectedObservation>();
  const conflicting = new Set<string>();
  const unresolved: string[] = [];
  for (const line of text.split(/[\n；;]+/u).map(line => line.trim()).filter(Boolean)) {
    const matches = products.filter(product => [product.name, product.id, ...(product.aliases ?? [])].some(name => line.includes(name)));
    const parts = Array.from(line.matchAll(positionPattern));
    if (matches.length !== 1 || parts.length === 0) {
      unresolved.push(line);
      continue;
    }
    const product = matches[0];
    for (const [index, part] of parts.entries()) {
      const marker = part[0];
      const isTotal = /总/u.test(marker);
      const location = locations.find(candidate => candidate.name === marker)
        ?? (/^仓库|^后仓/u.test(marker) ? locations.find(candidate => candidate.type === 'stockroom') : mainDisplay(product));
      const segment = line.slice(part.index + marker.length, parts[index + 1]?.index).replace(/^[\s:：]+|[\s，、,。]+$/gu, '');
      const quantity = readCount(segment, product.retailUnit);
      const locationId = isTotal ? undefined : location?.id;
      if (quantity === undefined || (!isTotal && !location) || (allowedLocationId && locationId !== allowedLocationId)) {
        unresolved.push(`${product.name} · ${marker} ${segment || '未报数'}`);
        continue;
      }
      const key = `${product.id}:${locationId ?? 'total'}`;
      if (conflicting.has(key)) continue;
      const earlier = entries.get(key);
      if (earlier && earlier.quantity !== quantity) {
        conflicting.add(key);
        entries.delete(key);
        unresolved.push(`${product.name} · ${locationId ? location?.name : '总库存'}的报数不一致`);
        continue;
      }
      entries.set(key, { skuId: product.id, locationId, quantity, source });
    }
  }
  return { entries: Array.from(entries.values()), unresolved };
}
