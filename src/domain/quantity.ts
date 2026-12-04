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
