import { useState } from 'react';
import { dayMs, resolveUpcomingHoliday } from '../domain/dates';
import { prepareAnswer, prepareStoreAnswer, questionIntent, questionIntents, questionProducts, storeQuestionLabels, type StoreQuestion } from '../domain/questions';
import type { LocationId, Product, Recommendation, SeasonalForecast, SkuId, StoreLedger, Task } from '../domain/types';
import { formatSimulationTime } from '../selectors/storeFacts';
import type { DecisionSection } from './DecisionBoard';
import type { ExecuteCommand } from './InventoryWorkbench';
import { money, operationsId } from './OperationsWorkbench';
import type { RequestStoreConfirmation } from './StoreDialog';
import { storeRecommendationCopy } from './StoreToday';
import './store-questions.css';

const taskNames: Record<string, string> = { verification: '核对库存', 'shelf-transfer': '补货架', 'pause-review': '复核暂停进货',
  purchase: '跟进进货', trial: '跟进新品试卖', promotion: '跟进促销活动', expiry: '核对临期商品', quarantine: '隔离过期商品' };

export default function StoreQuestions({ ledger, products, now, forecasts, execute, notice, onDiagnosis, onBag, onItems, onTasks, onVerify, onCount, requestConfirmation }: {
  ledger: StoreLedger; products: Product[]; now: number; forecasts: SeasonalForecast[]; execute: ExecuteCommand; notice: string;
  onDiagnosis: (locationId: LocationId | '') => void; onBag: () => void; onItems: (section: DecisionSection) => void;
  onTasks: (task?: Task, orderId?: string) => void; onVerify: (skuId: SkuId) => void; onCount: () => void; requestConfirmation: RequestStoreConfirmation;
}) {
  const [text, setText] = useState('');
  const [question, setQuestion] = useState<StoreQuestion>();
  const [asked, setAsked] = useState(false);
  const [skuId, setSkuId] = useState<SkuId | ''>('');
  const [area, setArea] = useState<LocationId | ''>('');
  const [external, setExternal] = useState(false);
  const [externalSku, setExternalSku] = useState<SkuId>(ledger.assortment[0]?.skuId ?? products[0].skuId);
  const [packs, setPacks] = useState('1');
  const [arrived, setArrived] = useState(false);
  const [days, setDays] = useState('1');
  const [preview, setPreview] = useState<ReturnType<typeof prepareAnswer>>();
  const [reportIndex, setReportIndex] = useState<number>();
  const [status, setStatus] = useState('');
  const { storeId } = ledger.store;
  const intent = questionIntent(text);
  const matches = questionProducts(text, products);
  const inStore = products.filter(product => ledger.assortment.some(row => row.skuId === product.skuId &&
    (row.status === 'active' || row.status === 'trial')) || ledger.recommendations.some(rec => rec.skuId === product.skuId && rec.status === 'pending'));
  const choices = matches.length ? matches : inStore.length ? inStore : products;
  const chosen = (matches.length === 1 ? matches[0].skuId : skuId) || undefined;
  const needsProduct = asked && !question && ['explanation', 'replenishment', 'shelf'].some(kind => intent === kind) && !chosen;
  const holiday = resolveUpcomingHoliday(now);
  const labels = { ...storeQuestionLabels, holiday: holiday ? holiday.name + '备什么货？' : storeQuestionLabels.holiday };
  const storeAnswer = question && prepareStoreAnswer(ledger, now, question, forecasts);
  const answer = asked && !question && !needsProduct && prepareAnswer(ledger, products, now, {
    text, skuId: chosen ?? products[0].skuId, locationId: area, packs: 0, arrived: false, expectedAt: now,
  });
  const report = reportIndex === undefined ? undefined : ledger.externalPurchases[reportIndex];
  const activeCart = ledger.carts.find(row => row.status === 'editing' || row.status === 'review');
  const clearPreview = () => { setPreview(undefined); setReportIndex(undefined); setStatus(''); };
  const askStore = (key: StoreQuestion) => { setExternal(false); setQuestion(key); setAsked(false); setStatus(''); };
  const run = (command: Parameters<ExecuteCommand>[0], success: string) => {
    const applied = execute(command);
    setStatus(applied ? success : 'failed');
    return applied;
  };
  const renderRecommendation = (rec: Recommendation, mode?: StoreQuestion) => {
    const product = products.find(row => row.skuId === rec.skuId)!;
    const { purchase, payload } = rec;
    const inList = activeCart?.linkedRecommendationIds.includes(rec.recommendationId);
    const canAdd = !mode && purchase && purchase.recommendedPacks > 0 && rec.type === 'replenish' && rec.confidence === 'verified';
    const group = rec.type === 'holiday' ? 'holiday' : rec.type === 'trial' ? 'introduce' :
      rec.type === 'pause' ? 'pause' : rec.type === 'expiry' || rec.type === 'quarantine' ? 'clear' : 'replenish';
    const batchTask = group === 'clear' && ledger.tasks.find(task => task.linkedRecommendationIds.includes(rec.recommendationId) &&
      ['pending', 'working', 'waiting'].includes(task.status));
    return <div className="question-item" key={rec.recommendationId} data-sku={rec.skuId} data-recommendation-id={rec.recommendationId}>
      <strong>{rec.title}</strong>
      {purchase && (rec.type === 'holiday' ? <p>预计缺口 {purchase.netUnits} {product.retailUnit}</p> :
        <p>{rec.type === 'estimate' || rec.confidence === 'estimated' ? '估算参考 · ' : ''}{purchase.recommendedPacks} 箱 · {money(purchase.amountCents)}</p>)}
      {rec.type !== 'holiday' && <p>{storeRecommendationCopy(rec, product)}</p>}
      {rec.type === 'verify' ? <button type="button" className="button secondary small" onClick={() => onVerify(rec.skuId)}>去核对{product.name}库存</button> :
        rec.type === 'pause' && mode === 'slow' ? <button type="button" className="button secondary small" onClick={() => requestConfirmation({
          title: '确认暂停进货', detail: `暂停「${product.name}」进货 ${payload.pauseDays} 天？`, confirmLabel: '确认暂停',
          onConfirm: () => run({ type: 'decide-recommendation', storeId, recommendationId: rec.recommendationId,
            revision: rec.revision, choice: 'accept', commandId: operationsId() },
          `已暂停${product.name}进货，可在进度与订单查看复核安排。`),
        })}>暂停进货 {payload.pauseDays} 天</button> :
        canAdd ? <button type="button" className="button secondary small" onClick={() => {
          if (inList || execute({ type: 'add-to-cart', storeId, recommendationId: rec.recommendationId, revision: rec.revision, commandId: operationsId() })) onBag();
          else setStatus('failed');
        }}>{inList ? '查看进货清单' : '加入进货清单'}</button> :
        (mode === 'today' || rec.type === 'expiry' || rec.type === 'quarantine') &&
          <button type="button" className="button secondary small" onClick={() => batchTask ? onTasks(batchTask) : onItems(group)}>
            {group === 'clear' ? '去核对这批货' : group === 'pause' ? '查看暂停建议' : group === 'introduce' ? '核对试卖建议' : rec.type === 'shelf' ? '查看补架建议' : '打开日常补货单'}
          </button>}
    </div>;
  };
  return <section className="store-questions" aria-label="经营问答">
    <div className="question-shortcuts" aria-label="常用问题">{(Object.keys(labels) as StoreQuestion[]).map(key =>
      <button className="button secondary small" type="button" key={key} aria-pressed={question === key && !external} onClick={() => askStore(key)}>{labels[key]}</button>)}
    </div>
    {storeAnswer && !external && <article className="r4-panel r6-answer" aria-label="问答结果" aria-live="polite">
      <p><strong>{storeAnswer.summary}</strong></p>
      {storeAnswer.items.map(item => {
        if (item.kind === 'recommendation') return renderRecommendation(item.value, question);
        if (item.kind === 'order') return <div className="question-item" key={item.value.orderId} data-order-id={item.value.orderId}>
          <strong>到货提醒 · {formatSimulationTime(item.value.expectedAt)}</strong>
          <p>{item.value.lines.map(line => products.find(product => product.skuId === line.skuId)?.name).join('、')}</p>
          <button type="button" className="button secondary small" onClick={() => onTasks(undefined, item.value.orderId)}>查看到货订单</button>
        </div>;
        const task = item.value;
        const product = products.find(product => product.skuId === task.payload.skuId);
        const from = ledger.locations.find(location => location.locationId === task.payload.fromLocationId);
        const to = ledger.locations.find(location => location.locationId === task.payload.toLocationId);
        return <div className="question-item" key={task.taskId} data-task-id={task.taskId}>
          <strong>{product?.name ?? '门店'} · {taskNames[task.type] ?? '店内待办'}</strong>
          {question === 'shelf' ? <>
            <p>{from?.name ?? '原位置'} → {to?.name ?? '补架位置'} · {task.payload.units} {product?.retailUnit}</p>
            <button type="button" className="button primary small" onClick={() => run({
              type: 'complete-task', storeId, taskId: task.taskId, commandId: operationsId(),
            }, `已确认${product?.name ?? ''}补架。`)}>确认补架</button>
          </> : <button type="button" className="button secondary small" onClick={() => onTasks(task)}>查看待办</button>}
        </div>;
      })}
      {storeAnswer.needsStock && <button type="button" className="button secondary small" onClick={onCount}>去盘点库存</button>}
      {question === 'replenishment' && storeAnswer.items.some(item => item.kind === 'recommendation' && item.value.type === 'replenish') &&
        <button type="button" className="button primary small" onClick={() => onItems('replenish')}>打开日常补货单</button>}
      {question === 'holiday' &&
        <button type="button" className="button primary small" onClick={() => onItems('holiday')}>打开{holiday?.name ?? '节日'}备货单</button>}
      {question === 'trial' && storeAnswer.items.length > 0 &&
        <button type="button" className="button primary small" onClick={() => onItems('introduce')}>打开新品试卖单</button>}
    </article>}
    {!external && <form onSubmit={event => {
      event.preventDefault();
      setStatus('');
      if (intent === 'external') {
        if (matches.length === 1) setExternalSku(matches[0].skuId);
        setExternal(true); setQuestion(undefined); setAsked(false);
        return;
      }
      const typed = text.trim().replace(/[？?]$/, '');
      const exact = (Object.keys(labels) as StoreQuestion[]).find(key => [labels[key], storeQuestionLabels[key]].some(label => label.replace(/？$/, '') === typed));
      const wholeStore = exact ?? (!matches.length && !/为什么|解释|依据/.test(text) ? (
        /卖不动|慢销|卖得慢/.test(text) ? 'slow' : /临期|过期/.test(text) ? 'expiry' : /补架|上架/.test(text) ? 'shelf' :
        /今天补什么|补货|进货/.test(text) ? 'replenishment' : undefined) : undefined);
      if (wholeStore) askStore(wholeStore);
      else { setQuestion(undefined); setAsked(true); }
    }}>
      <label className="r2-field">问题<input value={text} placeholder="例如：为什么建议补饮用水？" onChange={event => {
        setText(event.target.value); setQuestion(undefined); setAsked(false); setSkuId(''); setStatus('');
      }} /></label>
      <button type="submit" className="button primary small" disabled={!text.trim()}>问一问</button>
    </form>}
    {needsProduct && !external && <label className="r2-field">你想问哪款商品？<select value={skuId} onChange={event =>
      setSkuId(choices.find(product => product.skuId === event.target.value)?.skuId ?? '')}>
      <option value="">选择商品</option>{choices.map(product => <option key={product.skuId} value={product.skuId}>{product.name}</option>)}
    </select></label>}
    {answer && !external && <article className="r4-panel r6-answer" aria-label="问答结果" aria-live="polite">
      <p><strong>{answer.summary}</strong></p>
      {answer.recommendation && renderRecommendation(answer.recommendation)}
      {answer.issues?.map(issue => <p key={issue.issueId} data-issue-id={issue.issueId}>{issue.title}</p>)}
      {answer.area !== undefined && <>
        <label className="r2-field">问答区域<select value={area} onChange={event => setArea(ledger.locations.find(row => row.locationId === event.target.value)?.locationId ?? '')}>
          <option value="">全部已记录区域</option>{ledger.locations.map(location => <option key={location.locationId} value={location.locationId}>{location.name}</option>)}
        </select></label>
        <button type="button" className="button secondary small" onClick={() => onDiagnosis(answer.area!)}>前往区域诊断</button>
      </>}
      {answer.command?.type === 'complete-task' && <button type="button" className="button primary small"
        onClick={() => run({ ...answer.command!, commandId: operationsId() }, '已确认补架。')}>确认补架</button>}
    </article>}
    {external ? <section aria-label="登记其他渠道进货">
      <h3>登记其他渠道进货</h3>
      <form onSubmit={event => {
        event.preventDefault(); clearPreview();
        setPreview(prepareAnswer(ledger, products, now, {
          text: questionIntents.external, skuId: externalSku, locationId: '', packs: Number(packs), arrived, expectedAt: arrived ? now : now + Number(days) * dayMs,
        }));
      }}>
        <label className="r2-field">外采商品<select value={externalSku} onChange={event => {
          setExternalSku(products.find(product => product.skuId === event.target.value)!.skuId); clearPreview();
        }}>{products.map(product => <option key={product.skuId} value={product.skuId}>{product.name}</option>)}</select></label>
        <label className="r2-field">外采箱数（箱）<input type="number" value={packs} min="1" max="9999" step="1" required placeholder="例如 3"
          onChange={event => { setPacks(event.target.value); clearPreview(); }} /></label>
        <label className="r2-check"><input type="checkbox" checked={arrived} onChange={event => { setArrived(event.target.checked); clearPreview(); }} />外采已到货</label>
        {!arrived && <label className="r2-field">预计几天后到货（天）<input type="number" value={days} min="0" max="999" step="1" required placeholder="当天到货填 0"
          onChange={event => { setDays(event.target.value); clearPreview(); }} /></label>}
        <div className="r2-tabs"><button type="submit" className="button primary small">核对登记</button>
          <button type="button" className="button secondary small" onClick={() => { setExternal(false); setStatus(''); }}>返回问答</button></div>
      </form>
      {preview && <article className="r4-panel r6-answer" aria-label="操作预览">
        <p>{preview.summary}</p>
        {preview.command?.type === 'report-external-purchase' && <>
          <p>{preview.command.arrived ? '已到货' : `预计时间 ${formatSimulationTime(preview.command.expectedAt)}`} · 其他渠道</p>
          {!report && <button type="button" className="button primary small" onClick={() => {
            const commandId = operationsId();
            if (execute({ ...preview.command!, commandId })) {
              setReportIndex(ledger.externalPurchases.length); setStatus('已保存登记，请核对后确认报备。');
            } else setStatus('failed');
          }}>保存登记</button>}
          {report?.status === 'pending' && <button type="button" className="button primary small" onClick={() => run({
            type: 'confirm-external-purchase', storeId, reportId: report.reportId, commandId: operationsId(),
          }, '报备已确认。')}>确认报备</button>}
        </>}
      </article>}
    </section> : <button type="button" className="button subtle small" onClick={() => { setExternal(true); setStatus(''); }}>登记其他渠道进货</button>}
    {status && (status === 'failed' ? <p role="alert" className="r3-warning">{notice || '本次操作未保存。'}</p> : <p role="status">{status}</p>)}
  </section>;
}
