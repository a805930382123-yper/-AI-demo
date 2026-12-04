import { dayMs, historicalWindow, simulationDay } from './dates.ts';
import type { DiagnosisView, Issue, LocationId, Product, StoreLedger } from './types';

type Signal = Pick<Issue, 'type' | 'subjectKey' | 'title' | 'detail' | 'skuId' | 'locationIds' | 'severity' | 'evidenceRefs'> & { verified: boolean };

export function refreshIssues(ledger: StoreLedger, products: Product[], now: number): StoreLedger {
  const { store, inventory, sales } = ledger;
  const { firstDay, today } = historicalWindow(now);
  const signals: Signal[] = [];
  const insufficient = new Set<string>();

  if (!ledger.assortmentComplete || !store.dataSources.includes('POS')) {
    signals.push({
      type: 'missing-data', subjectKey: 'store-ledger', title: '门店数据待补全', detail: '在售范围或 POS 数据缺失，可先记录已核实商品与位置。',
      severity: 'today', verified: false, locationIds: [], evidenceRefs: [store.storeId],
    });
  }
  for (const item of inventory) {
    if (!ledger.assortment.some(row => row.skuId === item.skuId && (row.status === 'active' || row.status === 'trial'))) continue;
    const product = products.find(row => row.skuId === item.skuId)!;
    const { name, skuId, retailUnit } = product;
    const locationIds = item.positions.flatMap(position => position.scope === 'location' ? [position.locationId] : []);
    const input = { subjectKey: skuId, skuId, locationIds };
    const timeline = sales.filter(row => row.skuId === skuId && row.date >= firstDay && row.date < today);
    const salesDays = new Set(timeline.map(row => row.date)).size;
    const sold = timeline.reduce((sum, row) => sum + row.units, 0);
    const known = item.total.quality === 'effective' || item.total.quality === 'estimated' ? item.total.quantity : null;
    const covered = (offset: number) => new Date(Date.parse(today) - offset * dayMs).toISOString().slice(0, 10);
    const lastFour = Array.from({ length: 4 }, (_, i) => covered(i + 1));
    const recentCovered = lastFour.every(date => timeline.some(row => row.date === date));
    const zeroDays = recentCovered && timeline.filter(row => lastFour.includes(row.date)).every(row => row.units === 0);
    const bookQty = item.book.quantity;
    if (known === null) {
      if (!recentCovered && (bookQty ?? 0) > 0) insufficient.add('stock-anomaly/' + skuId);
      if (zeroDays && sold >= 28 && bookQty !== null && bookQty > 0) {
        signals.push({ ...input, type: 'stock-anomaly', title: `${name}账实待核验`,
          detail: `账面 ${bookQty} ${retailUnit}，连续 4 个有覆盖的日历日销量为 0。请核对货架和后仓。`,
          severity: 'today', verified: false, evidenceRefs: [item.book.eventId, ...timeline.filter(row => lastFour.includes(row.date)).map(row => row.eventId)],
        });
      } else {
        signals.push({ ...input, type: 'verify-stock', title: `${name}库存待核验`, detail: '当前总量缺乏有效核验，请补齐位置或记录可信总量。',
          severity: 'plan', verified: false, evidenceRefs: [item.total.eventId, ...item.positions.map(row => row.eventId)] });
      }
    } else {
      if (salesDays < 28) {
        insufficient.add('slow-stock/' + skuId);
        insufficient.add('stock-shortage/' + skuId);
      }
      const backroom = item.positions.find(position => position.scope === 'location' &&
        ledger.locations.some(row => row.locationId === position.locationId && row.type === 'backroom'));
      const emptyDisplay = item.positions.find(position => position.scope === 'location' && position.quantity === 0 &&
        position.quality === 'effective' && ledger.locations.some(row => row.locationId === position.locationId && row.type === 'display'));
      if (emptyDisplay && backroom?.quality === 'effective' && (backroom.quantity ?? 0) > 0) {
        signals.push({ ...input, type: 'shelf-gap', title: `${name}货架无货`, detail: `货架已确认 0 ${retailUnit}，后仓仍有 ${backroom.quantity} ${retailUnit}。`,
          severity: 'today', verified: true, evidenceRefs: [emptyDisplay.eventId, backroom.eventId] });
      }
      if (bookQty !== null && known !== bookQty && item.total.quality === 'effective') {
        signals.push({ ...input, type: 'stock-difference', title: `${name}账实有差异`,
          detail: `实盘 ${known} ${retailUnit}，ERP 账面 ${bookQty} ${retailUnit}，差异 ${known - bookQty} ${retailUnit}。`,
          severity: 'plan', verified: true, evidenceRefs: [item.total.eventId, item.book.eventId] });
      }
      if (salesDays === 28 && sold <= 7 && known > 0 && (sold === 0 || known * 28 >= 30 * sold)) {
        signals.push({ ...input, type: 'slow-stock', title: `${name}慢销积压`,
          detail: `近 28 天售出 ${sold} ${retailUnit}，库存 ${known} ${retailUnit}，${sold === 0 ? '暂无动销' : `覆盖约 ${Math.round(known * 28 / sold)} 天`}。`,
          severity: 'plan', verified: true, evidenceRefs: [item.total.eventId, ...timeline.map(row => row.eventId)] });
      }
      const coverage = store.constraints.coverageBySku[skuId] ?? store.constraints.coverageDays;
      if (salesDays === 28 && coverage && sold > 0 && !zeroDays) {
        const through = now + coverage * dayMs;
        const incoming = ledger.orders.filter(order => order.expectedAt <= through && ['confirmed', 'shipping', 'partial', 'exception'].includes(order.status));
        const units = incoming.flatMap(order => order.lines).filter(row => row.skuId === skuId)
          .reduce((sum, row) => sum + row.units - row.receivedUnits - row.cancelledUnits, 0);
        const need = Math.ceil(sold / 28 * coverage);
        if (need > known + units) signals.push({ ...input, type: 'stock-shortage', title: `${name}库存不足`,
          detail: `近 28 天销量 ${sold} ${retailUnit}。覆盖 ${coverage} 天预计需要 ${need}，现有 ${known}，相关在途 ${units}。`,
          severity: 'today', verified: true, evidenceRefs: [item.total.eventId, ...incoming.map(row => row.orderId), ...timeline.map(row => row.eventId)] });
      }
    }

    for (const batch of item.batches) {
      const remaining = (Date.parse(batch.expiresAt) - Date.parse(simulationDay(now))) / dayMs;
      if (batch.sellableStatus !== 'sellable' || remaining > 14 || batch.quantity === 0) continue;
      signals.push({ ...input, subjectKey: batch.batchId, locationIds: batch.locationId ? [batch.locationId] : locationIds,
        type: remaining < 0 ? 'expired-batch' : 'expiring-batch',
        title: `${name}${remaining < 0 ? '有已过期批次' : '有临期批次'}`,
        detail: `${batch.quantity} ${retailUnit}，到期日 ${batch.expiresAt}。`,
        severity: remaining < 0 ? 'urgent' : 'plan', verified: true, evidenceRefs: [batch.batchId] });
    }
  }

  const activeStatus = (issue: Issue) => issue.status !== 'resolved' && issue.status !== 'excluded';
  const current = new Set<string>();
  const issues = [...ledger.issues];
  for (const { verified, ...signal } of signals) {
    const history = issues.filter(row => row.type === signal.type && row.subjectKey === signal.subjectKey);
    const previous = history.find(activeStatus);
    const diagnosisScopes: DiagnosisView[] = signal.locationIds.length ? ['focus', 'area', 'full'] : ['focus', 'full'];
    if (previous) {
      current.add(previous.issueId);
      issues[issues.indexOf(previous)] = { ...previous, ...signal, diagnosisScopes, updatedAt: now,
        status: previous.status === 'working' || previous.status === 'follow-up' ? previous.status : verified ? 'confirmed' : 'pending' };
    } else {
      const issueId = [store.storeId, signal.type, signal.subjectKey, history.length + 1].join('/');
      current.add(issueId);
      issues.push({ ...signal, issueId, storeId: store.storeId, diagnosisScopes, status: verified ? 'confirmed' : 'pending', openedAt: now, updatedAt: now });
    }
  }
  return { ...ledger, issues: issues.map(issue => activeStatus(issue) && !current.has(issue.issueId) && !insufficient.has(issue.type + '/' + issue.subjectKey) ?
    { ...issue, status: 'resolved', updatedAt: now } : issue) };
}

export function selectDiagnosis(ledger: StoreLedger, view: DiagnosisView, locationId?: LocationId) {
  const priorities = { urgent: 0, today: 1, plan: 2, opportunity: 3 };
  return ledger.issues.filter(issue => issue.status !== 'resolved' && issue.status !== 'excluded' && issue.diagnosisScopes.includes(view) &&
    (view !== 'area' || locationId === undefined || issue.locationIds.includes(locationId)))
    .sort((a, b) => priorities[a.severity] - priorities[b.severity]);
}
