import { ArrowRight, ClipboardCheck, ScanLine } from 'lucide-react';
import { InventoryBatch } from './InventoryBatch';
import { confirmInventoryCount, inventoryAreas, inventoryPriorities, inventoryProducts, inventoryRecords, inventoryScopeLabel, inventoryStatus, retailUnit, startInventory, type InventoryEntry, type InventoryScope } from './storeInventory';
import type { Page } from './data';
import type { State } from './state';
import './inventory.css';

interface InventoryProps {
  state: State;
  commit: (next: State) => void;
  navigate: (page: Page) => void;
}

export function InventoryHome({ state, commit, navigate, onHistory, canStartNew }: InventoryProps & { onHistory: () => void; canStartNew: boolean }) {
  const session = state.inventory;
  const priorities = session ? [] : inventoryPriorities(state).slice(0, 3);
  const products = session ? inventoryProducts(session.scope, session.priorities) : [];
  const verified = products.filter(item => {
    const entry = session?.entries[item.id];
    return entry?.shelf !== undefined && entry.backroom !== undefined;
  }).length;
  const status = inventoryStatus(session);
  return <section className="inventory-home" aria-label="门店盘点">
    <div className="phone-section-title"><h2>门店盘点</h2>
      <button className="home-history" onClick={onHistory}><ClipboardCheck size={15} />历史记录</button></div>
    <article className="inventory-start-card">
      <div className="inventory-start-heading"><ScanLine size={24} /><div><h3>{session ? status : priorities.length ? `先核对 ${priorities.length} 款重点商品` : '选择盘点范围'}</h3>
        <p>{session ? `${inventoryScopeLabel(session.scope)} · 已核实 ${verified}/${products.length} 款` : priorities.length ?
          `${priorities[0].item.name} ${priorities[0].reason}` : '当前账面和销售记录没有标出重点异常。'}</p></div></div>
      {session?.countedAt ? <button className="button secondary" onClick={() => navigate('inventory-review')}>查看盘点结果<ArrowRight size={16} /></button> :
        (session || priorities.length > 0) && <button className="button primary" onClick={() => {
          if (!session) commit({ ...state, inventory: startInventory(state, { kind: 'focus' }) });
          navigate('inventory');
        }}>{session ? '继续盘点' : '开始重点核对'}<ArrowRight size={16} /></button>}
      {!session && <button className="button secondary" onClick={() => navigate('inventory-scope')}>选择区域或全店</button>}
      {canStartNew && <button className="button subtle" onClick={() => navigate('inventory-scope')}>开始新盘点</button>}
    </article>
  </section>;
}

export function Inventory({ state, commit, navigate, choosingScope, reviewing }: InventoryProps & { choosingScope: boolean; reviewing: boolean }) {
  const session = state.inventory;
  const start = (scope: InventoryScope) => {
    if (session && !session.countedAt) {
      const sameScope = inventoryScopeLabel(scope) === inventoryScopeLabel(session.scope);
      if (sameScope) {
        navigate('inventory');
        return;
      }
      const hasCounts = Object.values(session.entries).some(entry =>
        entry?.shelf !== undefined || entry?.backroom !== undefined || !!entry?.expiresOn);
      if (hasCounts && !window.confirm('切换范围会清除本轮已录入的盘点数据。确认切换吗？')) return;
    }
    commit({ ...state, inventory: startInventory(state, scope) });
    navigate('inventory');
  };
  if (choosingScope || !session) {
    const focus = inventoryPriorities(state).slice(0, 3);
    return <section className="inventory-work" aria-label="选择盘点范围">
    <article className="inventory-card"><h2>重点盘点</h2><p>{focus.length ? focus.map(row => row.item.name).join('、') : '当前没有标出的重点商品。'}</p>
      <button className="button primary" disabled={!focus.length} onClick={() => start({ kind: 'focus' })}>开始重点盘点<ArrowRight size={16} /></button></article>
    <article className="inventory-card"><h2>区域盘点</h2><p>按门店空间核对，选择你要盘的区域。</p>
      <div className="inventory-areas">{(Object.keys(inventoryAreas) as (keyof typeof inventoryAreas)[]).map(area =>
        <button key={area} className="button secondary" onClick={() => start({ kind: 'area', area })}>
          {inventoryAreas[area]}<span>{inventoryProducts({ kind: 'area', area }).length} 款</span><ArrowRight size={15} /></button>)}</div></article>
    <article className="inventory-card"><h2>全店盘点</h2><p>{inventoryProducts({ kind: 'full' }).length} 款在册商品，优先核对有风险的品项。</p>
      <button className="button secondary" onClick={() => start({ kind: 'full' })}>开始全店盘点<ArrowRight size={16} /></button></article>
    </section>;
  }

  const counted = session.countedAt ? state.inventoryHistory.find(snapshot => snapshot.id === session.id) : undefined;
  const rows = counted?.records ?? inventoryRecords(state, session);
  const entered = rows.filter(row => row.shelf !== undefined || row.backroom !== undefined).length;
  const verified = rows.filter(row => row.actual !== undefined).length;
  const showReview = reviewing || !!session.countedAt;
  const differences = rows.filter(row => row.difference !== undefined && row.difference !== 0).length;
  const referenceOnly = session.scope.kind === 'focus' ? [] : rows.filter(row =>
    !session.priorities?.[row.item.id] && row.shelf === undefined && row.backroom === undefined && row.expiresOn === undefined);
  const references = !showReview && session.scope.kind !== 'focus' ? rows.filter(row => !session.priorities?.[row.item.id]) : referenceOnly;
  const working = rows.filter(row => !references.includes(row));
  const priorityOrder = Object.keys(session.priorities ?? {});
  const priorityRank = new Map(priorityOrder.map((id, position) => [id, position]));
  working.sort((a, b) => (priorityRank.get(a.item.id) ?? rows.length) - (priorityRank.get(b.item.id) ?? rows.length));
  const edit = (itemId?: string, field: 'shelf' | 'backroom' = 'shelf') => {
    if (session.countedAt) commit({ ...state, inventory: { ...session, countedAt: undefined } });
    navigate('inventory');
    if (itemId) requestAnimationFrame(() => {
      const input = document.getElementById(`inventory-${field}-${itemId}`);
      const details = input?.closest('details');
      if (details) details.open = true;
      input?.focus();
    });
  };
  const updateEntries = (patches: Record<string, InventoryEntry>) => {
    const entries = { ...session.entries };
    for (const [id, patch] of Object.entries(patches)) entries[id] = { ...entries[id], ...patch };
    commit({ ...state, inventory: { ...session, entries, decisions: undefined } });
  };
  const renderRow = ({ item, shelf, backroom, expiresOn, actual, difference, facts }: typeof rows[number], reference = false) => {
      const unit = retailUnit(item);
      const countLabel = (qty?: number) => qty === undefined ? '未核实' : `${qty} ${unit}`;
      return <article className="inventory-card" key={item.id} id={'inventory-row-' + item.id}><h3>{item.name}</h3>
        {!showReview && <p>{session.priorities?.[item.id] ?? item.spec}</p>}
        {!showReview && <p className="inventory-reference-note">账面参考 {facts.onHand} {unit} · 在途 {facts.inTransit * facts.pack} {unit} · 28 天售出 {facts.sales28} {unit}</p>}
        {reference && showReview ? <p>账面参考 {facts.onHand} {unit} · 未盘点</p> : showReview ? <>
          <dl className="inventory-review-facts">
            <div><dt>账面库存</dt><dd>{countLabel(facts.onHand)}</dd></div>
            <div><dt>货架实盘</dt><dd>{countLabel(shelf)}</dd></div>
            <div><dt>后仓实盘</dt><dd>{countLabel(backroom)}</dd></div>
            <div><dt>实盘合计</dt><dd>{countLabel(actual)}</dd></div>
            <div><dt>账实差异</dt><dd>{difference === undefined ? '待核实' : `${difference > 0 ? '+' : ''}${difference} ${unit}`}</dd></div>
            <div><dt>最近到期日</dt><dd>{expiresOn ?? '未录入'}</dd></div>
          </dl>
          {!session.savedAt && <button className="button secondary small" aria-label={`修改${item.name}`} onClick={() => edit(item.id)}>修改盘点</button>}
        </> : <div className="inventory-entry-fields">
          {([['shelf', '货架实盘', shelf], ['backroom', '后仓实盘', backroom]] as const).map(([field, label, qty]) =>
            <label className="inventory-field" key={field}>{label}<span><input id={`inventory-${field}-${item.id}`} aria-label={`${item.name}${label}`}
              inputMode="numeric" placeholder="未核实" value={qty ?? ''} onChange={event => {
                const value = event.currentTarget.value;
                if (/^\d{0,5}$/.test(value)) updateEntries({ [item.id]: { [field]: value === '' ? undefined : Number(value) } });
              }} /> {unit}</span></label>)}
          <label className="inventory-field inventory-date">最近到期日 <input type="date" aria-label={`${item.name}最近到期日`}
            value={expiresOn ?? ''} onChange={event => updateEntries({ [item.id]: { expiresOn: event.currentTarget.value || undefined } })} /></label>
          {item.id === 'daily5' && (shelf === undefined || backroom === undefined) && <div className="inventory-quick-count">
            {shelf === undefined && <button className="button secondary small" onClick={() => updateEntries({ [item.id]: { shelf: 0 } })}>确认货架无货</button>}
            {shelf !== undefined && backroom === undefined && <><p>后仓还有几瓶？查过再填。</p>
              <button className="button secondary small" onClick={() => updateEntries({ [item.id]: { backroom: 0 } })}>确认后仓无货</button></>}
          </div>}
        </div>}
      </article>;
  };
  const exceptions = working.filter(row => row.difference !== undefined ? row.difference !== 0 : row.shelf !== undefined || row.backroom !== undefined || !!session.priorities?.[row.item.id]);
  return <section className="inventory-work" aria-label={inventoryScopeLabel(session.scope)}>
    <header className="inventory-work-heading"><h2>{inventoryScopeLabel(session.scope)}</h2><span>{inventoryStatus(session)}</span>
      <p>已核实 {verified} 款 · 已录数量 {entered} 款{referenceOnly.length > 0 && ` · 仅参考 ${referenceOnly.length} 款`}</p>
    </header>
    {!showReview && rows.length > 0 && <InventoryBatch products={rows.map(row => row.item)} confirm={updateEntries} />}
    {showReview && <div className="inventory-card inventory-difference" aria-label="差异摘要">
      <h2>差异摘要</h2><p>已核实 {verified} 款 · 账实有差异 {differences} 款 · 待核实 {working.length - verified} 款</p>
      {exceptions.length > 0 && <ul className="inventory-recheck">{exceptions.map(row => {
        const field = row.shelf === undefined ? 'shelf' : row.backroom === undefined ? 'backroom' : 'shelf';
        const problem = row.difference === undefined ? (row.shelf === undefined && row.backroom === undefined ? '两处待核实' : field === 'shelf' ? '货架待核实' : '后仓待核实') :
          `账实差 ${row.difference > 0 ? '+' : ''}${row.difference} ${retailUnit(row.item)}`;
        return <li key={row.item.id}><span>{row.item.name} · {problem}</span>{!session.savedAt && <button className="button secondary small"
          aria-label={`复核${row.item.name}${row.difference === undefined && row.shelf !== undefined ? '后仓' : ''}`} onClick={() => edit(row.item.id, field)}>复核</button>}</li>;
      })}</ul>}
    </div>}
    {working.map(row => renderRow(row))}
    {references.length > 0 && <details className="inventory-card inventory-references"><summary>其余 {references.length} 款{showReview ? ' · 账面参考' : ' · 按需核对'}</summary>
      <p>{showReview ? '这部分没有记录实盘。' : '按需打开商品核对，未录数量只作账面参考。'}</p>
      <div>{references.map(row => renderRow(row, true))}</div>
    </details>}
    {!session.savedAt && <div className="inventory-actions">
      {showReview && <button className="button secondary" onClick={() => edit()}>返回修改</button>}
      {!session.countedAt && <button className="button primary" disabled={!entered} onClick={() => {
        if (!showReview) { navigate('inventory-review'); return; }
        commit(confirmInventoryCount(state, session));
        navigate('today');
      }}>{showReview ? '确认盘点结果' : '查看差异摘要'}<ArrowRight size={16} /></button>}
    </div>}
  </section>;
}
