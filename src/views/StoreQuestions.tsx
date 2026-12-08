import { useState } from 'react';
import { dayMs } from '../domain/dates';
import { prepareAnswer, questionIntent, questionIntents } from '../domain/questions';
import type { LocationId, Product, SkuId, StoreLedger } from '../domain/types';
import { formatSimulationTime } from '../selectors/storeFacts';
import type { ExecuteCommand } from './InventoryWorkbench';
import { money, operationsId } from './OperationsWorkbench';
import { storeRecommendationCopy } from './StoreToday';

export default function StoreQuestions({ ledger, products, now, execute, notice, onDiagnosis, onBag }: {
  ledger: StoreLedger; products: Product[]; now: number; execute: ExecuteCommand; notice: string;
  onDiagnosis: (locationId: LocationId | '') => void; onBag: () => void;
}) {
  const [text, setText] = useState('');
  const [skuId, setSkuId] = useState<SkuId>(ledger.assortment[0]?.skuId ?? products[0].skuId);
  const [locationId, setLocationId] = useState<LocationId | ''>('');
  const [packs, setPacks] = useState('1');
  const [arrived, setArrived] = useState(false);
  const [days, setDays] = useState('1');
  const [answer, setAnswer] = useState<ReturnType<typeof prepareAnswer>>();
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pauseList, setPauseList] = useState(false);
  const query = text.replace('今天补什么', questionIntents.replenishment).replace('其他渠道进货登记', questionIntents.external);
  const intent = questionIntent(query);
  const invalidate = () => { setAnswer(undefined); setDone(false); setPauseList(false); setFailed(false); };
  const nextAt = arrived ? now : now + Number(days || 'x') * dayMs;
  const shortcuts = ['今天补什么', '哪些货慢销', '区域检查', '确认已补架', '其他渠道进货登记'];
  const report = done && answer?.command?.type === 'report-external-purchase' ? ledger.externalPurchases.at(-1) : undefined;
  const currentCart = ledger.carts.find(row => row.status === 'editing' || row.status === 'review');
  const rec = answer?.recommendation;
  const inList = currentCart?.linkedRecommendationIds.includes(rec?.recommendationId ?? '');
  const slow = pauseList ? ledger.recommendations.filter(row => row.type === 'pause' && row.status === 'pending') : [];
  return <section aria-label="经营问答">
    <div className="r2-tabs" aria-label="常用问题">{shortcuts.map(label => <button className="button secondary small" key={label}
      onClick={() => { setText(label); invalidate(); }}>{label}</button>)}</div>
    <form onSubmit={event => {
      event.preventDefault();
      setDone(false);
      setFailed(false);
      const isSlow = /慢销|卖得慢/.test(text);
      setPauseList(isSlow);
      setAnswer(isSlow ? undefined : prepareAnswer(ledger, products, now, { text: query, skuId, locationId, packs: Number(packs), arrived, expectedAt: nextAt }));
    }}>
      <label className="r2-field">问题<input value={text} placeholder="例如：为什么建议补饮用水？" onChange={event => { setText(event.target.value); invalidate(); }} /></label>
      {intent && intent !== 'diagnosis' && <label className="r2-field">问答商品<select aria-label="问答商品" value={skuId} onChange={event => {
        setSkuId(products.find(row => row.skuId === event.target.value)!.skuId); invalidate();
      }}>{products.map(product => <option key={product.skuId} value={product.skuId}>{product.name}</option>)}</select></label>}
      {intent === 'diagnosis' && <label className="r2-field">问答区域<select aria-label="问答区域" value={locationId} onChange={event => {
        setLocationId(ledger.locations.find(row => row.locationId === event.target.value)?.locationId ?? ''); invalidate();
      }}><option value="">全部已记录区域</option>{ledger.locations.map(location => <option key={location.locationId} value={location.locationId}>{location.name}</option>)}</select></label>}
      {intent === 'external' && <>
        <label className="r2-field">外采箱数（箱）<input type="number" value={packs} min="1" step="1" required placeholder="例如 3" onChange={event => { setPacks(event.target.value); invalidate(); }} /></label>
        <label className="r2-check"><input type="checkbox" checked={arrived} onChange={event => { setArrived(event.target.checked); invalidate(); }} />外采已到货</label>
        {!arrived && <label className="r2-field">预计几天后到货（天）<input type="number" value={days} min="0" step="1" required placeholder="当天到货填 0" onChange={event => { setDays(event.target.value); invalidate(); }} /></label>}
      </>}
      <button type="submit" className="button primary small" disabled={!text.trim()}>查询或预览</button>
    </form>
    {pauseList && <article className="r4-panel r6-answer" aria-label="问答结果">
      <strong>{slow.length ? '这些商品可以先暂停补货' : '目前没有需要暂停补货的商品。'}</strong>
      {slow.map(rec => <div key={rec.recommendationId} data-recommendation-id={rec.recommendationId}><p>{rec.title}。{rec.rationale[0]}</p>
        <button type="button" className="button secondary small" onClick={() => {
          const saved = execute({ type: 'decide-recommendation', storeId: ledger.store.storeId, recommendationId: rec.recommendationId,
            revision: rec.revision, choice: 'accept', commandId: operationsId() });
          setFailed(!saved); setDone(saved);
        }}>暂停进货 {rec.payload.pauseDays} 天</button></div>)}
      {done && <p role="status">已暂停进货，可在任务中心查看复核安排。</p>}
      {failed && notice && <p role="alert" className="r3-warning">{notice}</p>}
    </article>}
    {answer && <article className="r4-panel r6-answer" aria-label={answer.command ? '操作预览' : '问答结果'}>
      <strong>{answer.summary}</strong>
      {rec && <>
        {rec.purchase && <p>{rec.purchase.recommendedPacks} 箱 · {money(rec.purchase.amountCents)}</p>}
        <p data-recommendation-id={rec.recommendationId}>{storeRecommendationCopy(rec, products.find(product => product.skuId === rec.skuId)!)}</p>
        {rec.purchase && rec.purchase.recommendedPacks > 0 && rec.confidence === 'verified' && <button type="button" className="button secondary small" onClick={() => {
          if (inList) onBag();
          else if (execute({ type: 'add-to-cart', storeId: ledger.store.storeId, recommendationId: rec.recommendationId, revision: rec.revision, commandId: operationsId() })) onBag();
          else setFailed(true);
        }}>{inList ? '查看进货清单' : '加入进货清单'}</button>}
      </>}
      {answer.issues?.map(issue => <p key={issue.issueId} data-issue-id={issue.issueId}>{issue.title}</p>)}
      {answer.area !== undefined && <button className="button secondary small" onClick={() => onDiagnosis(answer.area!)}>前往区域诊断</button>}
      {answer.command?.type === 'report-external-purchase' && <p>{answer.command.arrived ? '已到货' : `预计时间 ${formatSimulationTime(answer.command.expectedAt)}`} · 其他渠道</p>}
      {answer.command && !done && <button className="button primary small" onClick={() => {
        const saved = execute({ ...answer.command!, commandId: operationsId() });
        setDone(saved); setFailed(!saved);
      }}>确认执行</button>}
      {done && <p role="status">{report?.status === 'pending' ? '已保存登记，请核对后确认报备。' : '已记录。'}</p>}
      {report?.status === 'pending' && <button className="button primary small" onClick={() => {
        setFailed(!execute({ type: 'confirm-external-purchase', storeId: ledger.store.storeId, reportId: report.reportId, commandId: operationsId() }));
      }}>确认报备</button>}
      {failed && notice && <p role="alert" className="r3-warning">{notice}</p>}
    </article>}
  </section>;
}
