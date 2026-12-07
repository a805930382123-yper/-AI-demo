import { useState } from 'react';
import { dayMs } from '../domain/dates';
import { prepareAnswer, questionIntent, questionIntents } from '../domain/questions';
import type { LocationId, Product, SkuId, StoreLedger } from '../domain/types';
import { formatSimulationTime } from '../selectors/storeFacts';
import type { ExecuteCommand } from './InventoryWorkbench';
import { money, operationsId } from './OperationsWorkbench';
import { storeRecommendationCopy } from './StoreToday';

export default function StoreQuestions({ ledger, products, now, execute, onDiagnosis, onPurchase }: {
  ledger: StoreLedger; products: Product[]; now: number; execute: ExecuteCommand;
  onDiagnosis: (locationId: LocationId | '') => void; onPurchase: () => void;
}) {
  const [text, setText] = useState('');
  const [skuId, setSkuId] = useState<SkuId>(ledger.assortment[0]?.skuId ?? products[0].skuId);
  const [locationId, setLocationId] = useState<LocationId | ''>('');
  const [packs, setPacks] = useState('1');
  const [arrived, setArrived] = useState(false);
  const [days, setDays] = useState('1');
  const [answer, setAnswer] = useState<ReturnType<typeof prepareAnswer>>();
  const [done, setDone] = useState(false);
  const intent = questionIntent(text);
  const invalidate = () => { setAnswer(undefined); setDone(false); };
  const nextAt = arrived ? now : now + Number(days || 'x') * dayMs;
  return <section aria-label="经营问答">
    <div className="fact-overview"><h2>经营问答</h2><p>基于当前演示货盘和业务规则</p></div>
    <div className="r2-tabs" aria-label="常用问题">{Object.values(questionIntents).map(label => <button className="button secondary small" key={label}
      onClick={() => { setText(label); invalidate(); }}>{label}</button>)}</div>
    <form onSubmit={event => {
      event.preventDefault();
      setDone(false);
      setAnswer(prepareAnswer(ledger, products, now, { text, skuId, locationId, packs: Number(packs), arrived, expectedAt: nextAt }));
    }}>
      <label className="r2-field">问题<input value={text} placeholder="例如：为什么建议补饮用水？" onChange={event => { setText(event.target.value); invalidate(); }} /></label>
      {intent && intent !== 'diagnosis' && <label className="r2-field">问答商品<select aria-label="问答商品" value={skuId} onChange={event => {
        setSkuId(products.find(row => row.skuId === event.target.value)!.skuId); invalidate();
      }}>{products.map(product => <option key={product.skuId} value={product.skuId}>{product.name}</option>)}</select></label>}
      {intent === 'diagnosis' && <label className="r2-field">问答区域<select aria-label="问答区域" value={locationId} onChange={event => {
        setLocationId(ledger.locations.find(row => row.locationId === event.target.value)?.locationId ?? ''); invalidate();
      }}><option value="">全部已记录区域</option>{ledger.locations.map(location => <option key={location.locationId} value={location.locationId}>{location.name}</option>)}</select></label>}
      {intent === 'external' && <>
        <label className="r2-field">外采箱数<input type="number" value={packs} min="1" step="1" onChange={event => { setPacks(event.target.value); invalidate(); }} /></label>
        <label className="r2-check"><input type="checkbox" checked={arrived} onChange={event => { setArrived(event.target.checked); invalidate(); }} />外采已到货</label>
        {!arrived && <label className="r2-field">预计几天后到货<input type="number" value={days} min="0" step="1" onChange={event => { setDays(event.target.value); invalidate(); }} /></label>}
      </>}
      <button type="submit" className="button primary small" disabled={!text.trim()}>查询或预览</button>
    </form>
    {answer && <article className="r4-panel r6-answer" aria-label={answer.command ? '操作预览' : '问答结果'}>
      <strong>{answer.summary}</strong>
      {answer.recommendation && <>
        {answer.recommendation.purchase && <p>{answer.recommendation.purchase.recommendedPacks} 箱 · {money(answer.recommendation.purchase.amountCents)}</p>}
        <p data-recommendation-id={answer.recommendation.recommendationId}>{storeRecommendationCopy(answer.recommendation,
          products.find(product => product.skuId === answer.recommendation!.skuId)!)}</p>
      </>}
      {answer.issues?.map(issue => <p key={issue.issueId} data-issue-id={issue.issueId}>{issue.title}</p>)}
      {answer.area !== undefined && <button className="button secondary small" onClick={() => onDiagnosis(answer.area!)}>前往区域诊断</button>}
      {answer.command?.type === 'report-external-purchase' && <p>预计时间 {formatSimulationTime(answer.command.expectedAt)}</p>}
      {answer.command && !done && <button className="button primary small" onClick={() => {
        if (execute({ ...answer.command!, commandId: operationsId() })) setDone(true);
      }}>确认执行</button>}
      {done && <p role="status">已记录。</p>}
      {done && answer.command?.type === 'report-external-purchase' && <button className="button secondary small" onClick={onPurchase}>前往外采确认</button>}
    </article>}
  </section>;
}
