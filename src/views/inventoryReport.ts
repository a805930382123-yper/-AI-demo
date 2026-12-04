import type { InventoryObservation, Location, LocationId, Product } from '../domain/types';

type CollectedObservation = Omit<InventoryObservation, 'observedAt' | 'confirmedAt'>;
const countPattern = /^(\d+|[一二两三四五六七八九]?十[一二三四五六七八九]?|[零一二两三四五六七八九])\s*([瓶听罐袋份盒包杯个条件桶])?$/u;
const unknownPattern = /^(?:未知|(?:还|尚)?(?:没|未)(?:有)?(?:看过?|查看|核实|盘点)|待核实|不确定|不知道|不清楚)$/u;

export function readCount(value: string, unit: string): number | null | undefined {
  const text = value.trim().replace(/^(?:还剩|还有|剩|为|确认|有(?!货))\s*/u, '');
  if (unknownPattern.test(text)) return null;
  if (/^(?:没有货?|没货|无货|空了)$/u.test(text)) return 0;
  const match = countPattern.exec(text);
  if (!match || (match[2] && match[2] !== unit)) return undefined;
  const raw = match[1];
  if (/^\d+$/u.test(raw)) {
    const result = Number(raw);
    return Number.isSafeInteger(result) ? result : undefined;
  }
  const digit = (character: string) => '零一二三四五六七八九'.indexOf(character.replace('两', '二'));
  const [tens, ones] = raw.split('十');
  return ones === undefined ? digit(tens) : (tens ? digit(tens) : 1) * 10 + (ones ? digit(ones) : 0);
}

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
