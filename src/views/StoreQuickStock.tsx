import { useState } from 'react';
import { BadgeCheck } from 'lucide-react';
import { Quantity } from '../Quantity';
import type { BusinessState } from '../domain/businessState';
import { dayMs, simulationDay } from '../domain/dates';
import type { Command } from '../domain/events';
import { isOpenOrder, remainingUnits } from '../domain/fulfillment';
import type { InventoryReading, LocationId, Product, StoreLedger } from '../domain/types';
import { locationOptions } from '../fixtures/locations';
import './quick-stock.css';

export type ExecuteBatch = (steps: (Command | ((state: BusinessState) => Command))[]) => boolean;
const id = () => crypto.getRandomValues(new Uint32Array(4)).join('-');

export default function StoreQuickStock({ ledger, product, now, executeBatch, notice, onReturn }: {
  ledger: StoreLedger; product: Product; now: number; executeBatch: ExecuteBatch; notice: string; onReturn: () => void;
}) {
  const { skuId, retailUnit } = product;
  const storeId = ledger.store.storeId;
  const item = ledger.inventory.find(row => row.skuId === skuId);
  const locations = locationOptions(ledger);
  const existingIds = (item?.positions ?? []).flatMap(position => position.scope === 'location' ? [position.locationId] : []);
  const shelf = locations.find(location => location.type === 'display' && existingIds.includes(location.locationId)) ?? locations.find(location => location.type === 'display')!;
  const rear = locations.find(location => location.type === 'backroom' && existingIds.includes(location.locationId)) ?? locations.find(location => location.type === 'backroom')!;
  const [positions, setPositions] = useState(() => [...new Set([shelf.locationId, rear.locationId, ...existingIds])]);
  const [inputs, setInputs] = useState<Partial<Record<LocationId, string | null>>>({});
  const [scope, setScope] = useState<'all' | 'other' | 'partial'>('all');
  const [phase, setPhase] = useState<'entry' | 'result' | 'receipt'>('entry');
  const [partial, setPartial] = useState(false);
  const [failed, setFailed] = useState(false);
  const unknown = positions.some(location => inputs[location] === null);
  const complete = scope !== 'partial' && !unknown;
  const confirmedCounts = positions.filter(location => typeof inputs[location] === 'string' && inputs[location] !== '');
  const count = confirmedCounts.reduce((sum, location) => sum + Number(inputs[location]), 0);
  const missing = confirmedCounts.length !== positions.length;
  const book = item?.book.quantity ?? null;
  const difference = book === null ? null : count - book;
  const extra = locations.find(location => !positions.includes(location.locationId));
  const save = () => {
    const sessionId = id();
    const readings = positions.flatMap<InventoryReading>(locationId => {
      const value = inputs[locationId];
      return value === undefined || value === '' ? [] : [{ skuId, quantity: value === null ? null : Number(value),
        source: 'manual', target: { scope: 'location', locationId } }];
    });
    const saved = executeBatch([
      { type: 'start-inventory', storeId, sessionId, scope: 'focus', targetIds: [skuId], commandId: id() },
      { type: 'record-inventory', storeId, sessionId, readings, commandId: id() },
      state => ({ type: 'confirm-inventory', storeId, sessionId, commandId: id(),
        observationIds: state.stores.find(row => row.store.storeId === storeId)!.sessions.find(row => row.sessionId === sessionId)!.observations.map(row => row.observationId),
        completeSkuIds: complete ? [skuId] : [], activateSkuIds: [] }),
    ]);
    setFailed(!saved);
    if (saved) { setPartial(!complete); setPhase('result'); }
  };

  if (phase === 'entry') {
    const anomaly = ledger.issues.some(issue => issue.skuId === skuId && issue.type === 'stock-anomaly' && issue.status !== 'resolved');
    return <section className="quick-stock" aria-label="快速核对库存">
      <header className="stock-brief"><h2>快速核对库存</h2><strong>{product.name}</strong>
        <p>{anomaly && '这款商品 4 天没卖出。'}{book !== null && `系统记录还有 ${book} ${retailUnit}。`}请核对实际存货。</p></header>
      <div className="quick-locations">{positions.map(locationId => {
        const location = locations.find(row => row.locationId === locationId)!;
        const field = location.type === 'backroom' ? location.name : `${location.name}（货架）`;
        return <fieldset className="quick-location" key={locationId}>
          <legend>{field}</legend>
          <label className="r2-field">实盘数量（{retailUnit}）<input aria-label={`${field}实盘数量（${retailUnit}）`} inputMode="numeric" placeholder="没货填 0" disabled={inputs[locationId] === null}
            value={inputs[locationId] ?? ''} onChange={event => { if (/^\d{0,5}$/.test(event.target.value)) setInputs({ ...inputs, [locationId]: event.target.value }); }} /></label>
          <button type="button" className="button secondary small" onClick={() => setInputs({ ...inputs, [locationId]: '0' })}>
            {location.type === 'backroom' ? '后仓也没货' : '货架没货了'}</button>
          <label className="r2-check"><input type="checkbox" checked={inputs[locationId] === null}
            onChange={event => setInputs({ ...inputs, [locationId]: event.target.checked ? null : '' })} />暂未查</label>
        </fieldset>;
      })}</div>
      <fieldset className="quick-scope"><legend>其他地方还有这款货吗？</legend>
        {(['all', 'other', 'partial'] as const).map(value => <label className="r2-check" key={value}><input type="radio" name="quick-scope" checked={scope === value}
          onChange={() => {
            setScope(value);
            if (value === 'other' && extra && positions.length === new Set([shelf.locationId, rear.locationId, ...existingIds]).size) setPositions([...positions, extra.locationId]);
          }} />{({ all: '没有，已全部查过', other: '还有其他存放位置', partial: '暂时不确定' })[value]}</label>)}
        {scope === 'other' && extra && <label className="r2-field">添加存放位置<select aria-label="添加存放位置" value="" onChange={event => {
          const selected = locations.find(location => location.locationId === event.target.value);
          if (selected) setPositions([...positions, selected.locationId]);
        }}><option value="">选择区域</option>{locations.filter(location => !positions.includes(location.locationId)).map(location =>
          <option value={location.locationId} key={location.locationId}>{location.name}</option>)}</select></label>}
      </fieldset>
      <p className="quick-preview" aria-live="polite">{!confirmedCounts.length ? '请先填写已查到的数量，空白不会计为零。' :
        complete && !missing ? `实盘 ${count} ${retailUnit}${difference === null ? '' : difference === 0 ? ' · 与系统记录一致' : ` · 比系统记录${difference < 0 ? '少' : '多'} ${Math.abs(difference)} ${retailUnit}`}` :
          `已录入 ${count} ${retailUnit}，还没核准整店总量。`}</p>
      {failed && notice && <p role="alert" className="r3-warning">{notice}</p>}
      <button type="button" className="button primary" disabled={(!readingsExist(inputs)) || (complete && missing)} onClick={save}>
        {complete ? '核对完成' : '保存已有记录'}</button>
    </section>;
  }

  const positionsNow = item?.positions ?? [];
  const quantityAt = (locationId: LocationId) => positionsNow.find(position => position.scope === 'location' && position.locationId === locationId)?.quantity ?? null;
  if (phase === 'receipt') return <section className="quick-result" aria-label="补架结果">
    <BadgeCheck size={36} aria-hidden="true" /><h2>货架已补好</h2>
    <p>货架 {quantityAt(shelf.locationId)} {retailUnit} · 后仓 {quantityAt(rear.locationId)} {retailUnit} · 总库存 {item?.total.quantity} {retailUnit}（不变）</p>
    <button type="button" className="button primary" onClick={onReturn}>返回首页</button>
  </section>;

  const pending = ledger.recommendations.find(rec => rec.skuId === skuId && rec.type === 'shelf' && rec.status === 'pending');
  const replenishment = ledger.recommendations.find(rec => rec.skuId === skuId && rec.type === 'replenish' && rec.status === 'pending');
  const task = ledger.tasks.find(row => row.type === 'shelf-transfer' && row.payload.skuId === skuId && ['pending', 'working'].includes(row.status));
  const move = pending?.payload ?? task?.payload;
  const tomorrow = simulationDay(now + dayMs);
  const arriving = ledger.orders.filter(order => isOpenOrder(order) && simulationDay(order.expectedAt) === tomorrow).flatMap(order => order.lines)
    .filter(line => line.skuId === skuId).reduce((sum, line) => sum + remainingUnits(line), 0);
  const accept: Command | undefined = pending && !task ? { type: 'decide-recommendation', storeId, recommendationId: pending.recommendationId,
    revision: pending.revision, choice: 'accept', commandId: id() } : undefined;
  const from = locations.find(location => location.locationId === move?.fromLocationId);
  const to = locations.find(location => location.locationId === move?.toLocationId);
  const invalidFrom = (item?.batches ?? []).filter(batch => batch.locationId === from?.locationId &&
    (batch.sellableStatus !== 'sellable' || batch.expiresAt < simulationDay(now))).reduce((sum, batch) => sum + batch.quantity, 0);
  const max = from && to ? Math.max(0, Math.min((quantityAt(from.locationId) ?? 0) - invalidFrom,
    (to.capacity ?? Infinity) - (quantityAt(to.locationId) ?? 0))) : 0;
  return <section className="quick-result" aria-label="核验结果">
    <h2>{partial ? '已保存已有记录' : '库存核对完成'}</h2><strong>{product.name}</strong>
    {partial ? <p>已记录这次查到的位置，未确认全店总库存。</p> : <>
      <p>店里实际还有 {item?.total.quantity} {retailUnit}（货架 {quantityAt(shelf.locationId)} · 后仓 {quantityAt(rear.locationId)}）。</p>
      {book !== null && <p>原系统记录 {book} {retailUnit}，本次实盘已更新。</p>}
      {replenishment?.purchase?.recommendedPacks === 0 && <p>不用急着进货，本次建议新增 0 箱。{arriving > 0 && `明日已有 ${arriving} ${retailUnit}在途。`}</p>}
    </>}
    {!partial && move && from && to && max > 0 ? <>
      <p className="quick-preview">建议从后仓拿 {move.units} {retailUnit}补到货架，可以按实际补货数量调整。</p>
      <ShelfStepper product={product} max={max} suggested={Number(move.units)} onDone={units => {
        const saved = executeBatch([...(accept ? [accept] : []), state => {
          const resolved = task ?? state.stores.find(row => row.store.storeId === storeId)!.tasks.find(row =>
            row.type === 'shelf-transfer' && row.linkedRecommendationIds.includes(pending!.recommendationId))!;
          const command: Command = { type: 'complete-task', storeId, taskId: resolved.taskId, units, commandId: id() };
          return command;
        }]);
        setFailed(!saved);
        if (saved) setPhase('receipt');
      }} />
      <button type="button" className="button subtle" onClick={() => {
        const saved = !accept || executeBatch([accept]);
        setFailed(!saved);
        if (saved) onReturn();
      }}>稍后再补</button>
    </> : <button type="button" className="button primary" onClick={onReturn}>返回首页</button>}
    {failed && notice && <p role="alert" className="r3-warning">{notice}</p>}
  </section>;
}

function readingsExist(inputs: Partial<Record<LocationId, string | null>>) {
  return Object.values(inputs).some(value => value !== undefined && value !== '');
}

function ShelfStepper({ product, max, suggested, onDone }: { product: Product; max: number; suggested: number; onDone: (units: number) => void }) {
  const [units, setUnits] = useState(Math.min(max, suggested));
  return <div className="quick-stepper"><Quantity item={{ name: product.name, unit: product.retailUnit }} label="实际补架数量" qty={units}
    minimum={1} maximum={max} update={setUnits} /><button type="button" className="button primary" disabled={units > max || units < 1}
    onClick={() => onDone(units)}>已补好 {units} {product.retailUnit}</button></div>;
}
