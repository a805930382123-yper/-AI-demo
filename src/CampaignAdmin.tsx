import { useState, type FormEvent } from 'react';
import { activeFeedback } from './feedback';
import { ChartNoAxesCombined, ChevronDown, Tags } from 'lucide-react';
import { newId, itemFacts, items, money, stores } from './data';
import { apply, type State } from './state';
import { campaignItem, campaignStatus, clearanceItems, dayString, defaultPromoPrice, displayReplacement, soldUnits, type Campaign } from './campaign';
import { CampaignResult } from './CampaignViews';
import { ProductSpecifications } from './ProductSpecifications';

export function CampaignAdmin({ state, commit }: { state: State; commit: (state: State) => void }) {
  const [composer, setComposer] = useState(false);
  const [editing, setEditing] = useState<Campaign | null>(null);
  const [itemId, setItemId] = useState(clearanceItems[0].id);
  const [start, setStart] = useState(dayString());
  const [end, setEnd] = useState(dayString(6));
  const [price, setPrice] = useState('4');
  const [placement, setPlacement] = useState('摆到水饮区前排，按活动价贴签。');
  const [targets, setTargets] = useState([0, 1]);
  const [message, setMessage] = useState('');
  const selected = targets.filter(index => state.eligibility[index]);
  const plans = state.campaignBook.plans.filter(plan => plan.source === '彩华下发');
  const unchanged = editing && itemId === editing.itemId && start === editing.start && end === editing.end &&
    Number(price) === editing.price && placement.trim() === editing.placement && selected.length === editing.shops.length &&
    editing.shops.every(shop => selected.includes(shop.index));
  function openComposer(plan: Campaign | null) {
    setEditing(plan);
    setItemId(plan?.itemId ?? clearanceItems[0].id);
    setPrice(String(plan?.price ?? 4));
    const freshStart = plan?.start && plan.start > dayString() ? plan.start : dayString();
    setStart(freshStart);
    setEnd(plan?.end && plan.end >= freshStart ? plan.end : dayString(6));
    setPlacement(plan?.placement ?? '摆到水饮区前排，按活动价贴签。');
    setTargets(plan?.shops.map(row => row.index) ?? [0, 1]);
    setComposer(true);
    setMessage('');
  }
  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected.length || !placement.trim() || unchanged) return;
    if (editing && !plans.some(plan => plan.id === editing.id && !plan.supersededBy)) { setMessage('此方案已更新，请打开最新版本后修改。'); return; }
    const conflict = plans.some(plan => !plan.supersededBy && plan.id !== editing?.id && plan.itemId === itemId && plan.start <= end && plan.end >= start &&
      plan.shops.some(row => selected.includes(row.index)));
    if (conflict) { setMessage('所选门店在这段时间已有同款活动，请调整日期或门店。'); return; }
    const plan: Campaign = { id: newId(), source: '彩华下发', itemId, start, end, price: Number(price), version: editing ? (editing.version ?? 1) + 1 : 1,
      placement: placement.trim(), shops: selected.map(index => ({ index })) };
    const history = state.campaignBook.plans.map(previous => previous.id === editing?.id ? { ...previous, supersededBy: plan.id,
      shops: previous.shops.map(row => row.preparation ? { ...row, preparation: undefined, sheetId: undefined } : row) } : previous);
    const affectsStore = selected.includes(0) || editing?.shops.some(row => row.index === 0);
    const sheet = affectsStore ? { ...state.sheet, skipped: { ...state.sheet.skipped, diagnosis: false },
      dirty: state.sheet.generated.diagnosis ? { ...state.sheet.dirty, diagnosis: true } : state.sheet.dirty } : state.sheet;
    const next = { ...state, sheet, campaignBook: { plans: [plan, ...history] },
      changes: [{ at: Date.now(), text: (editing ? '修订并重新下发' : '下发促销清库') + ' · ' + campaignItem(plan).name + ' · ' + selected.length + ' 家店' }, ...state.changes] };
    commit(apply(next, {}, []));
    setComposer(false);
    setEditing(null);
    setMessage('活动已下发，可切换门店手机端查看。');
  }
  return <section className="panel campaign-admin"><header className="panel-heading"><h2><Tags size={17} />促销方案与效果</h2>
    <button className="button primary small" aria-expanded={composer} onClick={() => { if (composer) setComposer(false); else openComposer(null); }}>{composer ? '收起编辑' : '发起促销方案'}</button></header>
    {composer && <form className="campaign-compose" onSubmit={publish}>
      {editing && <strong>修改活动 · 第 {(editing.version ?? 1) + 1} 版</strong>}
      <div className="campaign-form-fields"><label>积压商品<select value={itemId} onChange={event => {
        const item = clearanceItems.find(item => item.id === event.target.value)!;
        setItemId(item.id); setPrice(String(defaultPromoPrice(item))); setPlacement(item.advice ?? '');
      }}>{clearanceItems.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
      <label>贴签价（元/件）<input type="number" min=".01" step=".01" required value={price} onChange={e => setPrice(e.target.value)} /></label>
      <label>开始日期<input type="date" required min={dayString()} value={start} onChange={e => setStart(e.target.value)} /></label>
      <label>结束日期<input type="date" required min={start} value={end} onChange={e => setEnd(e.target.value)} /></label></div>
      <ProductSpecifications item={clearanceItems.find(item => item.id === itemId)!} />
      <label>陈列要求<input required value={placement} onChange={e => setPlacement(e.target.value)} /></label>
      <fieldset><legend>适用门店</legend>{stores.map((store, index) => <label key={store.name}><input type="checkbox" disabled={!state.eligibility[index]}
        checked={selected.includes(index)} onChange={e => setTargets(e.target.checked ? [...targets, index] : targets.filter(i => i !== index))} />
        {store.name}{!state.eligibility[index] && '（暂停推送）'}</label>)}</fieldset>
      <button className="button primary small" disabled={!selected.length || !placement.trim() || !!unchanged}>{editing ? '确认修改并重新下发至' : '确认下发至'} {selected.length} 家门店</button>
    </form>}
    {message && <p className="campaign-note" role="status">{message}</p>}
    {!plans.length && <p className="campaign-note">选择积压商品和适用门店，发布后可在这里查看门店反馈。</p>}
    {plans.map(plan => {
      const sales = plan.shops.reduce((n, row) => n + soldUnits(row), 0);
      const withResult = plan.shops.filter(row => row.result);
      const product = campaignItem(plan);
      return <article className="campaign-review" key={plan.id}>
        <header><h3>{product.name}{(plan.version ?? 1) > 1 && ' · 第 ' + plan.version + ' 版'}</h3><span>{plan.start} 至 {plan.end}</span>
          {plan.supersededBy ? <span className="badge neutral">历史方案</span> :
            <button className="button secondary small" onClick={() => { openComposer(plan); requestAnimationFrame(() => document.querySelector('.campaign-compose')?.scrollIntoView({ block: 'center' })); }}>修改方案</button>}</header>
        <ProductSpecifications item={product} />
        <p>下发 {plan.shops.length} 家 · 贴签价 {money(plan.price)}/件 · {plan.placement}</p>
        <p>门店反馈 · 有意报名 {plan.shops.filter(row => row.response?.choice === 'interested').length} 家 · 已跳过 {plan.shops.filter(row => row.response?.choice === 'skipped').length} 家</p>
        <dl className="campaign-metrics">{[['已看', plan.shops.filter(row => row.seenAt).length + ' 家'], ['采纳', plan.shops.filter(row => row.adoptedAt).length + ' 家'],
          ['已摆货', plan.shops.filter(row => row.executedAt).length + ' 家'], ['活动实售', withResult.length ? sales + ' 件' : '待回传']].map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {withResult.length > 0 && <p>已回传 {withResult.length} 家 · 库存合计 {withResult.reduce((sum, row) => sum + row.result!.opening, 0)} → {withResult.reduce((sum, row) => sum + row.result!.closing, 0)} 件 · 促销实收 {money(sales * plan.price)}（销售回放）</p>}
        <div className="campaign-shop-list">{plan.shops.map(row => <details key={row.index}>
          <summary><strong>{stores[row.index].name}</strong><span>{!row.executedAt && displayReplacement(state, plan, row) ? '原已确认 · 已换方案' : campaignStatus(row)}{row.declined?.reason && ' · ' + row.declined.reason}</span><ChevronDown size={14} /></summary>
          {row.result ? <CampaignResult plan={plan} row={row} /> : <p>{row.response ? `${row.response.choice === 'interested' ? '门店记录了报名意向' : '门店选择跳过此活动'} · ${new Date(row.response.at).toLocaleString('zh-CN')}` :
            row.declined ? '门店反馈 · ' + (row.declined.reason || '未填写原因') : row.executedAt ? '等待活动销售记录回传。' :
            displayReplacement(state, plan, row) ? '门店按新确认方案执行，保留本版确认记录。' :
            row.adoptedAt ? '门店已采纳，待确认贴签、摆货。' : row.seenAt ? '门店已查看活动，等待决定。' : '方案已送达，等待门店查看。'}</p>}
        </details>)}</div>
      </article>;
    })}
  </section>;
}

const monthOf = (at: number) => new Date(at).toLocaleDateString('sv-SE').slice(0, 7);
export function StoreLedger({ state, index }: { state: State; index: number }) {
  const [month, setMonth] = useState(dayString().slice(0, 7));
  const orders = index === 0 ? state.orderBook.orders : [];
  const placed = orders.filter(order => monthOf(order.createdAt) === month);
  const receipts = orders.flatMap(order => order.receipts.filter(receipt => monthOf(receipt.at) === month).map(receipt => ({ order, receipt })));
  const incoming = receipts.reduce((sum, { order, receipt }) => sum + receipt.lines.reduce((n, line) =>
    n + line.qty * (order.lines.find(item => item.itemId === line.itemId)?.price ?? 0), 0), 0);
  const relevant = state.campaignBook.plans.flatMap(plan => plan.shops.filter(row => row.index === index).map(row => ({ plan, row })));
  const results = relevant.filter(({ row }) => row.result && monthOf(row.result.at) === month);
  const confirmations = index === 0 ? state.activity.filter(event => !event.superseded && ['order', 'review'].includes(event.kind) && monthOf(event.at) === month) : [];
  const decisions = confirmations.flatMap(event => {
    const rows = event.decisions ?? event.receipt?.products.map(line => ({ itemId: line.skuId, name: line.name,
      section: '采购' as const, quantity: line.quantity, unitPrice: line.unitPrice, advice: undefined })) ?? [];
    return rows.map(line => ({ ...line, event }));
  });
  const purchaseRows = decisions.filter(line => line.section === '采购' && (line.quantity ?? 0) > 0);
  const adjustmentRows = decisions.filter(line => {
    const item = items.find(item => item.id === line.itemId);
    return item && (line.section !== '采购' || item.group === 'introduce');
  });
  const confirmedPlans = relevant.filter(({ plan, row }) => plan.source === '彩华下发' && row.adoptedAt && monthOf(row.adoptedAt) === month);
  const sold = results.reduce((n, { row }) => n + soldUnits(row), 0);
  const revenue = results.reduce((n, { plan, row }) => n + soldUnits(row) * plan.price, 0);
  const released = results.reduce((n, { plan, row }) => {
    const item = campaignItem(plan);
    return n + (row.result!.opening - row.result!.closing) * item.price / itemFacts(item).pack;
  }, 0);
  const checked = index === 0 && state.orderBook.checkedAt && monthOf(state.orderBook.checkedAt) === month ? 1 : 0;
  const latestFeedback = activeFeedback(state, index).map(row => ({ at: row.at, text: row.name + ' · ' + row.reason }))
    .concat(index === 0 ? state.reports.map(report => ({ at: report.at, text: report.text })) : [])
    .sort((a, b) => b.at - a.at)[0];
  const shortage = orders.flatMap(order => order.receipts.length ? order.lines.filter(line => line.received < line.qty) : [])[0];
  const pending = relevant.find(({ plan, row }) => !row.declined && row.response?.choice !== 'skipped' && !row.result && (!plan.supersededBy || row.adoptedAt) &&
    (row.executedAt || !displayReplacement(state, plan, row)) && (plan.end >= dayString() || row.executedAt));
  const openTask = shortage ? shortage.name + ' 还差 ' + (shortage.qty - shortage.received) + ' ' + shortage.unit :
    pending ? campaignItem(pending.plan).name + ' · ' + campaignStatus(pending.row) : orders.some(order => order.lines.some(line => line.received < line.qty)) ? '采购单待门店收货' : '暂无待跟进事项';
  const nextVisit = shortage ? '先核实补送日期，再跟店主确认实收。' : pending ? pending.row.executedAt ? '一起复看促销前后销量和货架余量。' :
    pending.row.adoptedAt ? '到店先帮忙核对价签和货架陈列。' : pending.row.response?.choice === 'interested' ? '向店主跟进活动报名意向。' : '先看看余货，再和店主商量促销方案。' :
    latestFeedback ? '先跟店主确认最近的反馈是否已解决。' : '先核对重点商品的现货和最近收货情况。';
  return <section className="campaign-ledger"><div className="campaign-title"><h3><ChartNoAxesCombined size={16} />本月经营结果</h3>
    <input aria-label="账本月份" type="month" value={month} onChange={e => setMonth(e.target.value)} /></div>
    <p>按订单提交、门店实收和活动销售回传的月份入账。</p>
    <dl className="campaign-metrics">{[['已下单', money(placed.reduce((n, order) => n + order.lines.reduce((total, line) => total + line.amount, 0), 0))],
      ['已收货值', money(incoming)], ['促销实售', sold + ' 件'], ['促销实收', money(revenue)], ['减少库存占款', money(released)]].map(([k, v]) =>
      <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    <h4>原始记录</h4>
    {orders.filter(order => placed.includes(order) || receipts.some(record => record.order.id === order.id)).map(order => <details key={order.id}>
      <summary>采购单 · {new Date(order.createdAt).toLocaleDateString('zh-CN')} · {order.lines.length} 款商品 <ChevronDown size={14} /></summary>
      {order.lines.map(line => <p key={line.itemId}>{line.name} · 下单 {line.qty} {line.unit} · 累计实收 {line.received} {line.unit}</p>)}
      {order.receipts.map((receipt, i) => <p key={i}>收货 {new Date(receipt.at).toLocaleString('zh-CN')} · {receipt.lines.map(line =>
        (order.lines.find(item => item.itemId === line.itemId)?.name ?? '') + ' × ' + line.qty).join('、')}</p>)}
    </details>)}
    {results.map(({ plan, row }) => <details key={plan.id}><summary>{campaignItem(plan).name} · {plan.source} <ChevronDown size={14} /></summary><CampaignResult plan={plan} row={row} /></details>)}
    {!placed.length && !receipts.length && !results.length && <p>本月还没有采购、收货或促销回传记录。</p>}
    <h4>本月执行清单确认记录</h4>
    <details><summary>已确认采购草稿 · {money(purchaseRows.reduce((sum, line) => sum + (line.quantity ?? 0) * (line.unitPrice ?? 0), 0))} <ChevronDown size={14} /></summary>
      {purchaseRows.length ? purchaseRows.map(line => <p key={line.event.id + line.itemId}>{new Date(line.event.at).toLocaleDateString('zh-CN')} · {line.name} · {line.quantity}
        {' '}{items.find(item => item.id === line.itemId)?.unit} × {money(line.unitPrice ?? 0)}{line.event.kind === 'review' && ' · 待放行'}</p>) : <p>本月暂无已确认采购草稿。</p>}
    </details>
    <details><summary>已确认经营调整 · {adjustmentRows.length + confirmedPlans.length} 项 <ChevronDown size={14} /></summary>
      {adjustmentRows.map(line => <p key={line.event.id + line.itemId}>{new Date(line.event.at).toLocaleDateString('zh-CN')} · {line.section === '采购' ? '新品试卖' : line.section === '暂停' ? '暂停进货' : '促销清库'}
        {' · '}{line.name}{line.advice && ' · ' + line.advice}</p>)}
      {confirmedPlans.map(({ plan, row }) => <p key={plan.id}>{new Date(row.adoptedAt!).toLocaleDateString('zh-CN')} · 彩华下发 · {campaignItem(plan).name} · 第 {plan.version ?? 1} 版 · {money(plan.price)}/件 · {plan.placement} · {plan.start} 至 {plan.end}</p>)}
      {!adjustmentRows.length && !confirmedPlans.length && <p>本月暂无已确认经营调整。</p>}
    </details>
    <details><summary>节时与断货改善估算 <ChevronDown size={14} /></summary>
      <p>单品核对 {checked} 次，按每次少花 2 分钟估算节时 {checked * 2} 分钟。</p><p>减少断货次数待积累同期缺货记录后估算。</p></details>
    <section className="campaign-brief"><h3>业务员拜访简报</h3><dl><dt>店主最近反馈</dt><dd>{latestFeedback?.text ?? '暂无反馈'}</dd>
      <dt>待跟进</dt><dd>{openTask}</dd><dt>这次进店先做</dt><dd>{nextVisit}</dd></dl></section>
  </section>;
}

