import { useState } from 'react';
import type { Command } from '../domain/events';
import { hasUnresolvedPosition, updateInventorySession } from '../domain/inventory';
import type { InventoryReading, InventorySession, Location, LocationId, Product, SkuId, StoreLedger } from '../domain/types';
import { locationOptions } from '../fixtures/locations';
import { parseInventoryReport } from '../inventoryReport';
import { formatSimulationTime } from '../selectors/storeFacts';
import { StoreDisclosure } from './StoreDisclosure';
import '../inventory.css';

export type ExecuteCommand = (command: Command) => boolean;

const scopes = { focus: '重点盘点', area: '区域盘点', full: '全店盘点' };
const sources: Record<InventoryReading['source'], string> = { manual: '手工', text: '批量报数', voice: '语音模拟', photo: '照片模拟', barcode: '扫码模拟' };
const commandId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');

export function startCount(execute: ExecuteCommand, storeId: StoreLedger['store']['storeId'], scope: InventorySession['scope'], targetIds: InventorySession['targetIds']) {
  const id = commandId();
  return execute({ commandId: id, type: 'start-inventory', storeId, sessionId: id, scope, targetIds }) ? id : null;
}

export default function InventoryWorkbench({ ledger, products, execute, selected, onSelect, now, historyOnly = false, onResume }: {
  ledger: StoreLedger;
  products: Product[];
  execute: ExecuteCommand;
  selected: string | null;
  onSelect: (sessionId: string | null) => void;
  now: number;
  historyOnly?: boolean;
  onResume?: () => void;
}) {
  const [scope, setScope] = useState<InventorySession['scope']>('focus');
  const [targetSku, setTargetSku] = useState<SkuId>(ledger.assortment[0]?.skuId ?? products[0].skuId);
  const locations = locationOptions(ledger);
  const [targetLocation, setTargetLocation] = useState<LocationId>(locations[0].locationId);
  const session = ledger.sessions.find(row => row.sessionId === selected);
  return <section className="inventory-work r2-count" aria-label="现场盘点">
    <div className="fact-overview"><h2>{historyOnly ? '盘点记录' : '现场盘点'}</h2></div>
    {!historyOnly && (session?.status === 'draft' ?
      <CountForm key={session.sessionId} ledger={ledger} products={products} locations={locations} session={session}
        execute={execute} now={now} changeScope={() => onSelect(null)} /> :
      <article className="inventory-card">
        <h3>选择盘点范围</h3>
        <div className="r2-tabs" aria-label="盘点范围">
          {(Object.entries(scopes) as [InventorySession['scope'], string][]).map(([value, text]) =>
            <button key={value} className="button secondary small" aria-pressed={scope === value} onClick={() => setScope(value)}>{text}</button>)}
        </div>
        {scope === 'focus' && <label className="r2-field">重点商品<select aria-label="重点商品" value={targetSku} onChange={event => {
          const next = products.find(row => row.skuId === event.target.value);
          if (next) setTargetSku(next.skuId);
        }}>{products.map(product => <option key={product.skuId} value={product.skuId}>{product.name}</option>)}</select></label>}
        {scope === 'area' && <label className="r2-field">盘点区域<select aria-label="盘点区域" value={targetLocation} onChange={event => {
          const next = locations.find(row => row.locationId === event.target.value);
          if (next) setTargetLocation(next.locationId);
        }}>{locations.map(location => <option key={location.locationId} value={location.locationId}>{location.name}</option>)}</select></label>}
        <button className="button primary" onClick={() => {
          const next = startCount(execute, ledger.store.storeId, scope, scope === 'focus' ? [targetSku] : scope === 'area' ? [targetLocation] : []);
          if (next) onSelect(next);
        }}>开始{scopes[scope]}</button>
      </article>)}
    {historyOnly && ledger.sessions.length === 0 && <p className="fact-empty">还没有盘点记录。</p>}
    {ledger.sessions.length > 0 && <section className="r2-history" aria-label="盘点历史">
      {!historyOnly && <h3>草稿与盘点历史</h3>}
      {[...ledger.sessions].reverse().map(row => <StoreDisclosure key={row.sessionId} className="inventory-card" data-session-id={row.sessionId}
        title={`${scopes[row.scope]} · ${formatSimulationTime(row.startedAt)} · ${row.status === 'draft' ? '草稿' : '已确认'}`}>
        {row.status === 'draft' && <button className="button secondary small" onClick={() => { onSelect(row.sessionId); onResume?.(); }}>继续本轮盘点</button>}
        {row.unmatched.length > 0 && <p>{row.unmatched.length} 条记录待匹配</p>}
        {row.confirmations.map(confirmation => <div key={confirmation.eventId}>
          <p>确认时间 {formatSimulationTime(confirmation.confirmedAt)}</p>
          {confirmation.differences.map(record => <p key={record.skuId}>
            {products.find(product => product.skuId === record.skuId)?.name}
            {record.effective === null ? ' · 总量待核验' : ` · 实盘 ${record.effective}`}
            {record.book === null ? '' : ` · 账面 ${record.book}`}
            {record.difference === null ? '' : ` · 账实差 ${record.difference}`}
          </p>)}
        </div>)}
      </StoreDisclosure>)}
    </section>}
  </section>;
}

function CountForm({ ledger, products, locations, session, execute, changeScope, now }: {
  ledger: StoreLedger; products: Product[]; locations: Location[]; session: InventorySession;
  execute: ExecuteCommand; changeScope: () => void; now: number;
}) {
  const candidates = session.scope === 'focus' ? products.filter(row => session.targetIds.includes(row.skuId)) : products;
  const availableLocations = session.scope === 'area' ? locations.filter(row => session.targetIds.includes(row.locationId)) : locations;
  const related = ledger.inventory.find(row => row.positions.some(position => position.scope === 'location' && session.targetIds.includes(position.locationId)));
  const [skuId, setSkuId] = useState<SkuId>(session.observations.at(-1)?.skuId ?? (session.scope === 'area' ? related?.skuId : undefined) ?? candidates[0].skuId);
  const [place, setPlace] = useState<LocationId | 'total'>(availableLocations[0].locationId);
  const [input, setInput] = useState('');
  const [unknown, setUnknown] = useState(false);
  const [scanSource, setScanSource] = useState(false);
  const [review, setReview] = useState<string[] | null>(null);
  const [complete, setComplete] = useState<SkuId[]>([]);
  const [activate, setActivate] = useState<SkuId[]>([]);
  const product = products.find(row => row.skuId === skuId)!;
  const draft = session.observations.filter(row => !row.confirmed);
  const selection = draft.filter(row => review?.includes(row.observationId));
  const selectedSkus = [...new Set(selection.map(row => row.skuId))];
  const { storeId, sessionId } = session;
  const canComplete = (id: SkuId) => selection.some(row => row.skuId === id && row.target.scope === 'location' && row.quantity !== null) &&
    !selection.some(row => row.skuId === id && row.target.scope === 'total' && row.quantity !== null);
  const unsubmitted = draft.filter(row => !review?.includes(row.observationId));
  const partialConfirmation = {
    type: 'confirm-inventory' as const, storeId, sessionId, observationIds: selection.map(row => row.observationId),
    completeSkuIds: [], activateSkuIds: activate.filter(id => selectedSkus.includes(id)),
  };
  const partialPreview = selection.length ? updateInventorySession(ledger, partialConfirmation, products, locations, now, 'preview') : null;
  const unknownPosition = (id: SkuId) => {
    const projected = partialPreview && 'ledger' in partialPreview ? partialPreview.ledger : ledger;
    return hasUnresolvedPosition(id, projected.inventory.find(row => row.skuId === id)?.positions ?? [], unsubmitted);
  };
  const confirmation = { ...partialConfirmation, completeSkuIds: complete.filter(id => canComplete(id) && !unknownPosition(id)) };
  const preview = confirmation.completeSkuIds.length ? updateInventorySession(ledger, confirmation, products, locations, now, 'preview') : partialPreview;
  const nameOf = (target: InventoryReading['target']) => target.scope === 'total' ? '全店总量' :
    locations.find(row => row.locationId === target.locationId)!.name;
  const record = (readings: InventoryReading[], unmatched?: string[]) => execute({
    type: 'record-inventory', commandId: commandId(), storeId, sessionId, readings, unmatched,
  });

  return <>
    <article className="inventory-card">
      <div className="r2-form-heading"><h3>{scopes[session.scope]}</h3><button className="button subtle small" onClick={changeScope}>切换盘点范围</button></div>
      <label className="r2-field">商品<select aria-label="盘点商品" value={skuId} onChange={event => {
        const next = candidates.find(row => row.skuId === event.target.value);
        if (next) { setSkuId(next.skuId); setScanSource(false); }
      }}>{candidates.map(row => <option key={row.skuId} value={row.skuId}>{row.name}</option>)}</select></label>
      <label className="r2-field">位置<select aria-label="盘点位置" value={place} onChange={event => {
        if (event.target.value === 'total') setPlace('total');
        else {
          const target = availableLocations.find(row => row.locationId === event.target.value);
          if (target) setPlace(target.locationId);
        }
      }}>
        {availableLocations.map(row => <option key={row.locationId} value={row.locationId}>{row.name}</option>)}
        {session.scope !== 'area' && <option value="total">全店总量</option>}
      </select></label>
      <label className="r2-field">实盘数量（{product.retailUnit}）<input aria-label="实盘数量" inputMode="numeric" placeholder="没货填 0" value={input} disabled={unknown}
        onChange={event => { if (/^\d{0,5}$/.test(event.target.value)) setInput(event.target.value); }} /></label>
      <label className="r2-check"><input type="checkbox" checked={unknown} onChange={event => setUnknown(event.target.checked)} />记录为未知</label>
      <button className="button primary small" disabled={!unknown && input === ''} onClick={() => {
        if (record([{ skuId, target: place === 'total' ? { scope: 'total' } : { scope: 'location', locationId: place },
          quantity: unknown ? null : Number(input), source: scanSource ? 'barcode' : 'manual' }])) {
          setInput(''); setUnknown(false); setReview(null);
        }
      }}>存入盘点草稿</button>
    </article>

    <CountCapture products={candidates} locations={availableLocations} record={(readings, unmatched) => {
      const written = record(readings, unmatched);
      if (written) setReview(null);
      return written;
    }} useScan={skuId => { setSkuId(skuId); setScanSource(true); }} />

    {session.unmatched.length > 0 && <section className="inventory-card" aria-label="待匹配商品">
      <strong>待匹配商品</strong>
      <p>核对商品名称或条码后，可从商品列表选择并重新录入。</p>
      {session.unmatched.map(row => <p key={row}>{row}</p>)}
    </section>}

    {draft.length > 0 && <article className="inventory-card" aria-label={review ? '盘点差异复核' : '本轮草稿'}>
      <h3>{review ? '差异复核' : '本轮草稿'}</h3>
      {draft.map(row => {
        const productRow = products.find(product => product.skuId === row.skuId)!;
        const title = `${productRow.name} · ${nameOf(row.target)} · ${row.quantity === null ? '未知' : row.quantity + ' ' + productRow.retailUnit}`;
        const book = ledger.inventory.find(item => item.skuId === row.skuId)?.book.quantity;
        return <label key={row.observationId} className="r2-check">
          {review && <input type="checkbox" checked={review.includes(row.observationId)} onChange={event => {
            setReview(event.target.checked ? [...review, row.observationId] : review.filter(id => id !== row.observationId));
          }} />}
          <span>{title}{review && book != null && <small>ERP 账面总量 {book} {productRow.retailUnit}
            {row.target.scope === 'total' && row.quantity !== null ? ` · 预览账实差 ${row.quantity - book} ${productRow.retailUnit}` : ''}</small>}</span>
        </label>;
      })}
      {review ? <>
        {selectedSkus.map(id => {
          const name = products.find(row => row.skuId === id)!.name;
          const hasAssortment = ledger.assortment.some(row => row.skuId === id && (row.status === 'active' || row.status === 'trial'));
          const canSummarize = canComplete(id);
          const needsRecheck = canSummarize && unknownPosition(id);
          return <div key={id}>
            {canSummarize && <label className="r2-check"><input type="checkbox" disabled={needsRecheck} checked={complete.includes(id) && !needsRecheck} onChange={event =>
              setComplete(event.target.checked ? [...complete, id] : complete.filter(sku => sku !== id))} />{name} · 已核实全部存放位置</label>}
            {needsRecheck && <p>仍有位置数量未知。可先提交已核实的位置，补核后再确认总量。</p>}
            {!hasAssortment && <label className="r2-check"><input type="checkbox" checked={activate.includes(id)} onChange={event =>
              setActivate(event.target.checked ? [...activate, id] : activate.filter(sku => sku !== id))} />确认{name}在售</label>}
          </div>;
        })}
        {preview && ('reason' in preview ? <p role="alert">{preview.reason}</p> : preview.confirmation?.differences.map(row =>
          <p key={row.skuId} className="fact-empty">{products.find(product => product.skuId === row.skuId)?.name}
            {row.effective === null ? ' · 总量待核验' : ' · 实盘总量 ' + row.effective}
            {row.difference === null ? '' : ' · 账实差 ' + row.difference}</p>))}
        <p>只提交勾选项。未勾选的观察保留在草稿。</p>
        <div className="r2-tabs">
          <button className="button secondary small" onClick={() => setReview(null)}>返回调整</button>
          <button className="button primary small" disabled={!preview || 'reason' in preview} onClick={() => {
            if (execute({ ...confirmation, commandId: commandId() })) {
              setReview(null); setComplete([]); setActivate([]);
            }
          }}>确认提交</button>
        </div>
      </> : <button className="button secondary small" onClick={() => {
        setReview(draft.map(row => row.observationId)); setComplete([]); setActivate([]);
      }}>查看差异摘要</button>}
    </article>}
  </>;
}

function CountCapture({ products, locations, record, useScan }: {
  products: Product[]; locations: Location[];
  record: (readings: InventoryReading[], unmatched?: string[]) => boolean;
  useScan: (skuId: SkuId) => void;
}) {
  const [text, setText] = useState('');
  const [barcode, setBarcode] = useState('');
  const [source, setSource] = useState<'text' | 'voice' | 'photo'>('text');
  const [preview, setPreview] = useState<{ readings: InventoryReading[]; unmatched: string[]; note?: string; scanSku?: SkuId }>();
  const locationName = (id: LocationId) => locations.find(row => row.locationId === id)!.name;
  const merch = locations.find(row => row.type === 'display');
  const backroom = locations.find(row => row.type === 'backroom');
  const [displayId, setDisplayId] = useState(merch?.locationId);
  const parse = (value: string, from: typeof source) => {
    const parsed = parseInventoryReport(value, products.map(product => ({
      id: product.skuId, name: product.name, unit: product.retailUnit, skuId: product.skuId,
    })));
    const readings: InventoryReading[] = [];
    const unmatched = [...parsed.unresolved];
    for (const { item, entry } of parsed.rows) {
      if (entry.shelf !== undefined && displayId) readings.push({ skuId: item.skuId, target: { scope: 'location', locationId: displayId }, quantity: entry.shelf, source: from });
      else if (entry.shelf !== undefined) unmatched.push(item.name + ' · 货架位置不在本轮范围');
      if (entry.backroom !== undefined && backroom) readings.push({ skuId: item.skuId, target: { scope: 'location', locationId: backroom.locationId }, quantity: entry.backroom, source: from });
      else if (entry.backroom !== undefined) unmatched.push(item.name + ' · 后仓不在本轮范围');
    }
    for (const issue of parsed.unverified) unmatched.push(issue.item + ' · ' + issue.field + ' · ' + issue.reason);
    const expiry = parsed.rows.filter(row => row.entry.expiresOn).map(row => `${row.item.name} ${row.entry.expiresOn}`).join('、');
    setPreview({ readings, unmatched, note: expiry ? `识别到期日 ${expiry}。批次未确认，日期未写入库存。` : undefined });
  };
  return <StoreDisclosure className="inventory-card inventory-batch" title="批量报数与模拟识别">
    {merch && <label className="r2-field">报数对应货架<select aria-label="报数对应货架" value={displayId} onChange={event => {
      setDisplayId(locations.find(row => row.locationId === event.target.value)?.locationId); setPreview(undefined);
    }}>{locations.filter(row => row.type === 'display').map(row => <option value={row.locationId} key={row.locationId}>{row.name}</option>)}</select></label>}
    <label><span>现场报数</span><textarea aria-label="现场报数" placeholder={`${products[0].name}货架 4 ${products[0].retailUnit}`} value={text}
      onChange={event => { setText(event.target.value); setSource('text'); setPreview(undefined); }} /></label>
    <div className="r2-tabs">
      <button className="button secondary small" disabled={!text.trim()} onClick={() => parse(text, source)}>提取观察</button>
      {(['voice', 'photo'] as const).map(kind => <button key={kind} className="button secondary small" onClick={() => {
        const sample = `${products[0].name}${merch ? '货架' : '后仓'} ${kind === 'voice' ? 4 : 6} ${products[0].retailUnit}`;
        setText(sample); setSource(kind); parse(sample, kind);
      }}>{kind === 'voice' ? '模拟语音' : '模拟拍照'}</button>)}
    </div>
    <label className="r2-field">模拟条码<input aria-label="模拟条码" placeholder="输入商品条码" value={barcode}
      onChange={event => { setBarcode(event.target.value); setPreview(undefined); }} /></label>
    <button className="button secondary small" disabled={!barcode.trim()} onClick={() => {
      const match = products.find(row => row.barcode === barcode.trim() || row.skuId === barcode.trim());
      setPreview({ readings: [], unmatched: match ? [] : ['未识别商品条码'], scanSku: match?.skuId,
        note: match ? '识别商品 ' + match.name + '。请确认后录入数量。' : '未匹配该条码。' });
    }}>模拟扫码</button>
    {preview && <div className="inventory-batch-preview" aria-label="观察待确认">
      <strong>观察待确认</strong>
      {preview.note && <p>{preview.note}</p>}
      {preview.readings.map(row => <p key={row.skuId + (row.target.scope === 'location' ? row.target.locationId : '')}>
        {products.find(product => product.skuId === row.skuId)?.name} · {row.target.scope === 'location' ? locationName(row.target.locationId) : '全店总量'} · {row.quantity}
      </p>)}
      {preview.unmatched.map((row, i) => <p key={i}>待复核 · {row}</p>)}
      {preview.scanSku && <button className="button primary small" onClick={() => { useScan(preview.scanSku!); setPreview(undefined); }}>确认识别商品</button>}
      {(preview.readings.length > 0 || preview.unmatched.length > 0) && <button className="button primary small" onClick={() => {
        if (record(preview.readings, preview.unmatched)) setPreview(undefined);
      }}>确认并存入草稿</button>}
    </div>}
  </StoreDisclosure>;
}
