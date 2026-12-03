import type { Item } from './data';
import { retailUnit, type InventoryEntry } from './storeInventory';

const aliases: Record<string, string> = { daily5: '冰红茶', diagnosis1: '冰糖雪梨', diagnosis10: '芒果布丁' };
const markers = /(货架上?|架上)|(后仓里?|仓库里?)|(最近到期日|到期日|到期|效期)/g;
const exactCount = /^(\d{1,5}|[一二两三四五六七八九]?十[一二三四五六七八九]?|[零一二两三四五六七八九])(?:\s*整?([瓶听罐袋份盒包杯个条件箱提]))?$/;
const unknownCount = /^(?:未知|(?:还|尚|尚且)?(?:没|未)(?:有)?(?:看过?|查看|核实|盘点)|待核实|不确定|不知道|不清楚)$/;

export function parseInventoryReport(report: string, products: Item[]) {
  const rows = new Map<string, { item: Item; entry: InventoryEntry }>();
  const unresolved: string[] = [];
  const unverified: { item: string; field: string; reason: string; line: string }[] = [];
  for (const line of report.split(/[\n；;]+/).map(line => line.trim()).filter(Boolean)) {
    const matches = products.filter(item => line.includes(item.name) || (aliases[item.id] && line.includes(aliases[item.id])));
    const parts = [...line.matchAll(markers)];
    if (matches.length !== 1 || !parts.length) { unresolved.push(line); continue; }
    const item = matches[0];
    const unit = retailUnit(item);
    const entry: InventoryEntry = {};
    for (const [index, part] of parts.entries()) {
      const field = part[1] ? 'shelf' : part[2] ? 'backroom' : 'expiresOn';
      const label = field === 'shelf' ? '货架' : field === 'backroom' ? '后仓' : '到期日';
      const nextPart = parts[index + 1];
      let phrase = line.slice(part.index + part[0].length, nextPart?.index)
        .replace(/[\s，、,:：。]+$/u, '')
        .replace(/^[\s:：]*/, '');
      if (nextPart) phrase = phrase.replace(/\s*(?:和|及|跟|并且)\s*$/, '');
      if (field === 'expiresOn') {
        const date = phrase.replace(/^(?:为|至)[\s:：]*/, '');
        const time = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date) : NaN;
        if (!Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === date) entry.expiresOn = date;
        else unverified.push({ item: item.name, field: label, reason: '请填写有效日期', line });
        continue;
      }
      const value = phrase.replace(/^(?:(?:还剩|还有|也有|也|有(?!货)|剩|是|为|确认)[\s:：]*)+/, '');
      if (/^(?:没有货?|没货|无货|已经空了|空了)$/.test(value)) { entry[field] = 0; continue; }
      const count = exactCount.exec(value);
      if (!count || (count[2] && count[2] !== unit)) {
        const reason = count ? `请按${unit}报数` : unknownCount.test(value) ? '数量尚未确认' : `请报准确的${unit}数`;
        unverified.push({ item: item.name, field: label, reason, line });
        continue;
      }
      const raw = count[1];
      if (/^\d+$/.test(raw)) entry[field] = Number(raw);
      else {
        const digit = (char: string) => '零一二三四五六七八九'.indexOf(char.replace('两', '二'));
        const [tens, ones] = raw.split('十');
        entry[field] = ones === undefined ? digit(tens) : (tens ? digit(tens) : 1) * 10 + (ones ? digit(ones) : 0);
      }
    }
    if (Object.keys(entry).length) rows.set(item.id, { item, entry: { ...rows.get(item.id)?.entry, ...entry } });
  }
  return { rows: [...rows.values()], unresolved, unverified };
}
