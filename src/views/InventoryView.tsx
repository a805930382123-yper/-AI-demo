import { useState } from 'react';
import { ArrowLeft, Barcode, ClipboardCheck, ClipboardList, History, MapPin } from 'lucide-react';
import { previewInventoryConfirmation } from '../domain/inventory';
import type { BusinessEvent, BusinessState, InventoryObservation, InventoryScope, InventorySession, Location, LocationId, Product, SkuId } from '../domain/types';
import type { BusinessCommand, CommandResult } from '../services/businessService';
import { selectInventoryLocations } from '../selectors/business';
import type { StoreFacts } from './LedgerView';
import { extractObservations, readCount } from './inventoryReport';
import { Alert, Badge, Empty, RowButton, formatDate, formatQuantity, newCommandId } from './shared';

export type Run = (command: BusinessCommand) => CommandResult;
export type InventoryTarget = { skuId?: SkuId; locationId?: LocationId };
type DraftObservation = Omit<InventoryObservation, 'observedAt' | 'confirmedAt'>;

const scopeLabels: Record<InventoryScope, string> = { focus: '重点盘点', area: '区域盘点', full: '全店盘点' };
const scopeDetails: Record<InventoryScope, string> = { focus: '选择需要核实的商品', area: '选择本次盘点的区域', full: '逐步核验已知商品范围' };
const sourceLabels: Record<InventoryObservation['source'], string> = { manual: '手动录入', text: '批量报数', photo: '模拟照片', voice: '模拟语音', scan: '模拟扫码' };
const locationKey = (locationId?: LocationId) => locationId ?? 'total';

function locationName(locations: Location[], locationId?: LocationId): string {
  return locationId ? locations.find(location => location.id === locationId)?.name ?? locationId : '总库存';
}

function InventoryHistory({ sessions, products, locations, events }: {
  sessions: InventorySession[]; products: BusinessState['products']; locations: Location[]; events: BusinessEvent[];
}) {
  const completed = [...events].reverse().flatMap(event => {
    const session = sessions.find(item => item.id === event.payload.sessionId);
    if (!session) return [];
    const observations = Array.isArray(event.payload.observations) ? event.payload.observations as InventoryObservation[] : [];
    const verifiedProducts = Array.isArray(event.payload.completeLocationSkuIds) ? event.payload.completeLocationSkuIds as SkuId[] : [];
    const activeProducts = Array.isArray(event.payload.activeSkuIds) ? event.payload.activeSkuIds as SkuId[] : [];
    return [{ id: event.id, time: event.occurredAt, session, observations, verifiedProducts, activeProducts }];
  });
  return <section className="demo-card demo-stack">
    <div className="demo-heading"><h2><History size={16} /> 盘点历史</h2><Badge tone="neutral">{completed.length} 次</Badge></div>
    {completed.length === 0 ? <Empty>暂无已提交的盘点</Empty> : completed.map(({ id, time, session, observations, verifiedProducts, activeProducts }) => <details className="demo-disclosure" key={id}>
      <summary>{scopeLabels[session.scope]}{session.locationId ? ` · ${locationName(locations, session.locationId)}` : ''} · {formatDate(time)}</summary>
      <span className="demo-data-id">{session.id}</span>
      <ul className="demo-row-list demo-plain-list">
        {observations.map(item => <li key={`${item.skuId}:${locationKey(item.locationId)}`}>
          {products[item.skuId].name} · {locationName(locations, item.locationId)} · {formatQuantity(item.quantity, products[item.skuId].retailUnit)}
        </li>)}
        {verifiedProducts.length > 0 && <li>已核实所有位置 · {verifiedProducts.map(id => products[id].name).join('、')}</li>}
        {activeProducts.length > 0 && <li>确认在售 · {activeProducts.map(id => products[id].name).join('、')}</li>}
      </ul>
    </details>)}
  </section>;
}

function CapturePreview({ products, activeProduct, locations, mainDisplay, onSave, allowedLocationId }: {
  products: Product[]; activeProduct: Product; locations: Location[];
  mainDisplay: (product: Product) => Location | undefined;
  onSave: (entries: DraftObservation[]) => boolean; allowedLocationId?: LocationId;
}) {
  const [report, setReport] = useState('');
  const [scan, setScan] = useState('');
  const [scanMatch, setScanMatch] = useState<Product | null>(null);
  const [scanResult, setScanResult] = useState(false);
  const [preview, setPreview] = useState<ReturnType<typeof extractObservations>>();
  const [captureSource, setCaptureSource] = useState<InventoryObservation['source']>('text');
  const exampleLocation = (product: Product) => locations.find(location => location.id === allowedLocationId)?.name ?? mainDisplay(product)?.name ?? '总库存';
  const example = `${activeProduct.name} ${exampleLocation(activeProduct)} 2${activeProduct.retailUnit}`;

  const previewCapture = (source: InventoryObservation['source'], text: string) => {
    setCaptureSource(source);
    setPreview(extractObservations(text, products, locations, source, mainDisplay, allowedLocationId));
  };
  const scanBarcode = () => {
    const matched = products.find(product => [product.barcode, product.id].includes(scan.trim().toUpperCase()));
    setScanResult(true);
    setScanMatch(matched ?? null);
  };
  return <details className="demo-card demo-disclosure">
    <summary>批量报数与模拟识别</summary>
    <div className="demo-stack">
      <label className="demo-field">现场报数
        <textarea className="demo-textarea" placeholder={example} value={report} onChange={event => { setReport(event.currentTarget.value); setPreview(undefined); }} />
      </label>
      <div className="demo-actions">
        <button type="button" className="demo-button compact" disabled={!report.trim()} onClick={() => previewCapture('text', report)}>预览报数</button>
        <button type="button" className="demo-button compact" onClick={() => { setReport(example); previewCapture('photo', example); }}>模拟照片</button>
        <button type="button" className="demo-button compact" onClick={() => { setReport(example); previewCapture('voice', example); }}>模拟语音</button>
      </div>
      <div className="demo-inline-form">
        <label className="demo-field">模拟扫码
          <input className="demo-input" value={scan} placeholder={activeProduct.barcode} onChange={event => { setScan(event.currentTarget.value); setScanResult(false); }} />
        </label>
        <button type="button" className="demo-button compact" onClick={scanBarcode} disabled={!scan.trim()}>匹配条码</button>
        <button type="button" className="demo-button plain compact" onClick={() => { setScan(activeProduct.barcode); setScanResult(false); }}>填入示例</button>
      </div>
      {scanResult && (scanMatch ? <div className="demo-stack">
        <p>已匹配 {scanMatch.name} · {scanMatch.id}</p>
        <button type="button" className="demo-button compact" onClick={() => {
          const text = `${scanMatch.name} ${exampleLocation(scanMatch)} 2${scanMatch.retailUnit}`;
          setReport(text);
          previewCapture('scan', text);
        }}>预览扫码样例</button>
      </div> : <Alert error>商品待匹配。请核对条码，或返回范围选择登记商品。</Alert>)}
      {preview && <div className="demo-stack" aria-label="采集预览">
        <h3>{sourceLabels[captureSource]} · 观察待确认</h3>
        {preview.entries.length > 0 && <ul className="demo-row-list demo-plain-list">{preview.entries.map(entry => {
          const product = products.find(item => item.id === entry.skuId)!;
          return <li key={`${entry.skuId}:${locationKey(entry.locationId)}`}>{product.name} · {locationName(locations, entry.locationId)} · {formatQuantity(entry.quantity, product.retailUnit)}</li>;
        })}</ul>}
        {preview.unresolved.length > 0 && <Alert error>待核实：{preview.unresolved.join('；')}</Alert>}
        <button type="button" className="demo-button compact primary" disabled={!preview.entries.length} onClick={() => {
          if (onSave(preview.entries)) setPreview(undefined);
        }}>录入这些观察到草稿</button>
      </div>}
    </div>
  </details>;
}

function InventorySessionView({ state, facts, session, locations, run, onBack }: {
  state: BusinessState; facts: StoreFacts; session: InventorySession; locations: Location[]; run: Run; onBack: () => void;
}) {
  const [sku, setSku] = useState(session.targetIds[0]);
  const [unsaved, setUnsaved] = useState<Partial<Record<SkuId, Record<string, string>>>>({});
  const [complete, setComplete] = useState<SkuId[]>([]);
  const [active, setActive] = useState<SkuId[]>([]);
  const [notice, setNotice] = useState<{ error?: boolean; text: string }>();
  const product = state.products[sku];
  const inputs = unsaved[sku] ?? {};
  const updateInput = (field: string, value: string) => setUnsaved(current => ({ ...current, [sku]: { ...current[sku], [field]: value } }));
  const dirty = Object.values(unsaved).some(fields => fields && Object.values(fields).some(value => value.trim()));
  const row = facts.rows.find(item => item.product.id === sku);
  const mainDisplay = (target: Product) => {
    const ledgerRow = facts.rows.find(item => item.product.id === target.id);
    const known = ledgerRow?.positions.find(item => item.location.type === 'display' && item.fact?.quantity != null)?.location;
    const selectedArea = locations.find(location => location.id === session.locationId && location.type === 'display');
    return selectedArea ?? known;
  };
  const fieldLocations = session.scope === 'area' && session.locationId
    ? locations.filter(item => item.id === session.locationId)
    : locations;
  const confirmed = session.status === 'confirmed';
  const pending = session.observations.filter(item => !item.confirmedAt && item.quantity !== null);
  const unknownLocationSkus = new Set(session.observations.filter(entry => entry.locationId && entry.quantity === null).map(entry => entry.skuId));
  const completeIds = complete.filter(id => !unknownLocationSkus.has(id));
  const includedInPreview = new Set([...pending.map(entry => entry.skuId), ...completeIds, ...active]);
  const preview = !confirmed && includedInPreview.size > 0
    ? previewInventoryConfirmation(state, facts.store.id, session.id, completeIds, active) : null;
  const scopeProducts = session.targetIds.map(id => state.products[id]);

  function save(entries: DraftObservation[]): boolean {
    const result = run({ type: 'save_observations', id: newCommandId('inventory-observe'), storeId: facts.store.id, sessionId: session.id, observations: entries });
    setNotice(result.ok ? { text: '已保存草稿。请复核后确认。' } : { error: true, text: result.error });
    return result.ok;
  }

  const saveManual = () => {
    const entries: DraftObservation[] = [];
    for (const [field, value] of Object.entries(inputs)) {
      if (!value.trim()) continue;
      const locationId = field === 'total' ? undefined : field as LocationId;
      const quantity = readCount(value, product.retailUnit);
      if (quantity === undefined) {
        setNotice({ error: true, text: `${locationName(locations, locationId)}：记入整数、0 或“未知”。` });
        return;
      }
      entries.push({ skuId: sku, locationId, quantity, source: 'manual' });
    }
    if (entries.length && save(entries)) setUnsaved(current => ({ ...current, [sku]: {} }));
  };
  const submit = () => {
    const result = run({
      type: 'confirm_inventory', id: newCommandId('inventory-confirm'), storeId: facts.store.id, sessionId: session.id,
      completeLocationSkuIds: completeIds, activeSkuIds: active,
    });
    if (!result.ok) {
      setNotice({ error: true, text: result.error });
      return;
    }
    setNotice({ text: '盘点已确认，最新事实已写入货盘。' });
    setComplete([]);
    setActive([]);
  };
  if (!product) return <Empty>盘点范围内暂无商品。</Empty>;

  return <div className="demo-stack">
    <div><button type="button" className="demo-button plain compact" onClick={onBack}><ArrowLeft size={16} /> 返回盘点范围</button></div>
    <section className="demo-card demo-stack">
      <div className="demo-heading"><h2><ClipboardList size={16} /> {scopeLabels[session.scope]}</h2><Badge tone="neutral">{confirmed ? '已确认' : session.status === 'partial' ? '已部分确认' : '草稿'}</Badge></div>
      {session.locationId && <p>{locationName(locations, session.locationId)}</p>}
      <span className="demo-data-id">{session.id} · {formatDate(session.startedAt)}</span>
      {notice && <Alert error={notice.error}>{notice.text}</Alert>}
      {!confirmed && <>
        <label className="demo-field">盘点商品
          <select className="demo-select" value={sku} onChange={event => setSku(event.currentTarget.value as SkuId)}>
            {scopeProducts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <div className="demo-data-list">
          <p>ERP 账面 {formatQuantity(row?.erp?.quantity, product.retailUnit)} · 有效总库存 {formatQuantity(row?.total?.quantity, product.retailUnit)}</p>
        </div>
        <div className="demo-form-grid">
          {!session.locationId && <CountInput key="total" name="总库存" value={inputs.total ?? ''} unit={product.retailUnit} setValue={value => updateInput('total', value)} />}
          {fieldLocations.map(location => <CountInput key={location.id} name={location.name} value={inputs[location.id] ?? ''} unit={product.retailUnit}
            setValue={value => updateInput(location.id, value)} />)}
        </div>
        <div className="demo-actions"><button type="button" className="demo-button primary" disabled={!Object.values(inputs).some(value => value.trim())} onClick={saveManual}>保存当前商品录入</button></div>
      </>}
    </section>
    {!confirmed && <CapturePreview key={sku} products={scopeProducts} activeProduct={product} locations={fieldLocations} mainDisplay={mainDisplay} onSave={save} allowedLocationId={session.locationId} />}
    <section className="demo-card demo-stack">
      <div className="demo-heading"><h2><ClipboardCheck size={16} /> {confirmed ? '盘点结果' : '结果复核'}</h2><Badge tone="neutral">{pending.length} 项待确认</Badge></div>
      {session.observations.length === 0 ? <Empty>暂无观察记录</Empty> : <ul className="demo-row-list demo-plain-list">
        {session.observations.map(item => <li key={`${item.skuId}:${locationKey(item.locationId)}`}>
          <strong>{state.products[item.skuId].name}</strong> · {locationName(locations, item.locationId)} · {formatQuantity(item.quantity, state.products[item.skuId].retailUnit)}
          <small className="demo-muted"> · {sourceLabels[item.source]} · {item.confirmedAt ? '已确认' : item.quantity === null ? '未核实' : '待确认'}</small>
        </li>)}
      </ul>}
      {!confirmed && <>
        <fieldset className="demo-check-list">
          <legend>确认项目</legend>
          {scopeProducts.map(item => {
            const assortment = facts.rows.find(candidate => candidate.product.id === item.id)?.assortment;
            const alreadyActive = assortment?.status === 'active' || assortment?.status === 'trial';
            const unknownPlace = unknownLocationSkus.has(item.id);
            const name = scopeProducts.length === 1 ? '' : `${item.name} · `;
            return <div key={item.id} className="demo-stack">
              <label><input type="checkbox" disabled={unknownPlace} checked={!unknownPlace && complete.includes(item.id)} onChange={event => {
                const checked = event.currentTarget.checked;
                setComplete(current => checked ? [...current, item.id] : current.filter(id => id !== item.id));
              }} />{name}已核实所有位置</label>
              {!alreadyActive && <label><input type="checkbox" checked={active.includes(item.id)} onChange={event => {
                const checked = event.currentTarget.checked;
                setActive(current => checked ? [...current, item.id] : current.filter(id => id !== item.id));
              }} />{name}确认商品在售</label>}
            </div>;
          })}
        </fieldset>
        {preview && ('error' in preview ? <Alert error>{preview.error}</Alert> : <section className="demo-stack" aria-label="账实差异预览">
          <h3>账实差异预览</h3>
          {preview.rows.filter(item => includedInPreview.has(item.skuId)).map(item => {
            const candidate = state.products[item.skuId];
            const unit = candidate.retailUnit;
            return <div key={item.skuId}>
              <strong>{candidate.name}</strong>
              <dl className="demo-data-list">
                <div><dt>ERP 账面库存</dt><dd>{formatQuantity(item.erpQuantity, unit)}</dd></div>
                <div><dt>拟确认总库存</dt><dd>{item.proposedTotal === null ? '暂不更新' : formatQuantity(item.proposedTotal, unit)}</dd></div>
                <div><dt>拟确认差异</dt><dd>{item.difference === null ? '—' : formatQuantity(item.difference, unit)}</dd></div>
              </dl>
            </div>;
          })}
        </section>)}
        <p>仅核验部分货架时可先确认已有记录。核实全部位置后，可计算有效总库存。</p>
        {dirty && <p>请先保存表单中已填写的数量。</p>}
        <div className="demo-actions">
          <button type="button" className="demo-button primary" disabled={dirty || !preview || 'error' in preview} onClick={submit}>确认并更新货盘</button>
        </div>
      </>}
    </section>
  </div>;
}

function CountInput({ name, unit, value, setValue }: { name: string; unit: string; value: string; setValue: (value: string) => void }) {
  return <div className="demo-count-input">
    <label className="demo-field">{name}（{unit}）
      <input className="demo-input" value={value} placeholder="数量" onChange={event => setValue(event.currentTarget.value)} />
    </label>
    <button type="button" className="demo-button plain compact" aria-label={`${name}标为未知`} onClick={() => setValue('未知')}>未知</button>
  </div>;
}

export function InventoryView({ state, facts, run, initialTarget }: { state: BusinessState; facts: StoreFacts; run: Run; initialTarget?: InventoryTarget }) {
  const [scope, setScope] = useState<InventoryScope>(initialTarget?.locationId ? 'area' : 'focus');
  const [targets, setTargets] = useState<SkuId[]>(initialTarget?.skuId ? [initialTarget.skuId] : []);
  const locations = selectInventoryLocations(state, facts.store.id);
  const [locationId, setLocationId] = useState<LocationId | undefined>(initialTarget?.locationId ?? locations[0]?.id);
  const [activeSession, setActiveSession] = useState<string>();
  const [barcode, setBarcode] = useState('');
  const [match, setMatch] = useState<{ message: string; error?: boolean }>();
  const [error, setError] = useState('');
  const sessions = facts.data.sessions;
  const session = sessions.find(item => item.id === activeSession);
  const candidateIds = Array.from(new Set([...facts.rows.map(row => row.product.id), ...targets]));
  if (session) return <InventorySessionView key={session.id} state={state} facts={facts} session={session} locations={locations} run={run} onBack={() => setActiveSession(undefined)} />;

  const captureBarcode = () => {
    const product = Object.values(state.products).find(item => item.barcode === barcode.trim().toUpperCase() || item.id === barcode.trim().toUpperCase());
    if (!product) {
      setMatch({ message: `条码 ${barcode.trim()} 待匹配。核对后可重新扫描。`, error: true });
      return;
    }
    setTargets(current => current.includes(product.id) ? current : [...current, product.id]);
    setMatch({ message: `已匹配 ${product.name} · ${product.id}` });
  };
  const start = () => {
    const sessionId = newCommandId('inventory');
    const explicitTargets = scope === 'focus' || scope === 'area' && targets.length ? targets : undefined;
    const result = run({
      type: 'start_inventory', id: newCommandId('inventory-start'), storeId: facts.store.id, scope, sessionId,
      ...(explicitTargets && { targetIds: explicitTargets }), ...(scope === 'area' && locationId && { locationId }),
    });
    if (result.ok) {
      setError('');
      setActiveSession(sessionId);
    } else setError(result.error);
  };

  return <div className="demo-stack">
    <section className="demo-card demo-stack">
      <div className="demo-heading"><h2><ClipboardList size={17} /> 智能盘点</h2></div>
      <div className="demo-tabs" role="group" aria-label="盘点范围">
        {(['focus', 'area', 'full'] as const).map(value => <button type="button" key={value} className="demo-tab" aria-pressed={scope === value}
          onClick={() => { setScope(value); setTargets([]); setError(''); }}>{scopeLabels[value]}</button>)}
      </div>
      <p>{scopeDetails[scope]}</p>
      {scope === 'area' && <label className="demo-field"><span className="demo-inline"><MapPin size={14} /> 盘点区域</span>
        <select className="demo-select" value={locationId ?? ''} onChange={event => setLocationId(event.currentTarget.value as LocationId)}>
          {locations.map(location => <option value={location.id} key={location.id}>{location.name}</option>)}
        </select>
      </label>}
      {scope !== 'full' && <>
        <fieldset className="demo-check-list">
          <legend>{scope === 'focus' ? '选择商品' : '指定商品（可选）'}</legend>
          {candidateIds.map(id => <label key={id}><input type="checkbox" checked={targets.includes(id)} onChange={event => {
            const checked = event.currentTarget.checked;
            setTargets(current => checked ? [...current, id] : current.filter(value => value !== id));
          }} />{state.products[id].name}</label>)}
        </fieldset>
        <details className="demo-disclosure">
          <summary><Barcode size={15} /> 扫码匹配新商品</summary>
          <div className="demo-stack">
            <div className="demo-inline-form">
              <label className="demo-field">模拟条码<input className="demo-input" placeholder="SIM-SKU-001" value={barcode} onChange={event => { setBarcode(event.currentTarget.value); setMatch(undefined); }} /></label>
              <button type="button" disabled={!barcode.trim()} className="demo-button compact" onClick={captureBarcode}>匹配商品</button>
            </div>
            {match && <Alert error={match.error}>{match.message}</Alert>}
          </div>
        </details>
      </>}
      {error && <Alert error>{error}</Alert>}
      <div className="demo-actions"><button type="button" className="demo-button primary" onClick={start}
        disabled={scope === 'focus' && targets.length === 0 || scope === 'area' && !locationId}>开始盘点</button></div>
    </section>
    {sessions.some(item => item.status !== 'confirmed') && <section className="demo-card demo-stack">
      <h2>继续盘点</h2>
      <ul className="demo-row-list">
        {sessions.filter(item => item.status !== 'confirmed').map(item => <li key={item.id}><RowButton title={scopeLabels[item.scope]}
          detail={`${item.locationId ? `${locationName(locations, item.locationId)} · ` : ''}${item.targetIds.map(id => state.products[id].name).join('、')}`}
          right={<Badge tone="neutral">{item.status === 'partial' ? '部分确认' : '草稿'}</Badge>} onClick={() => setActiveSession(item.id)} /></li>)}
      </ul>
    </section>}
    <InventoryHistory sessions={sessions} products={state.products} locations={locations}
      events={state.events.filter(event => event.type === 'inventory_confirmed' && event.storeId === facts.store.id)} />
  </div>;
}
