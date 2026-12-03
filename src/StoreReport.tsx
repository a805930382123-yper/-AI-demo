import { useEffect, useRef, useState } from 'react';
import { Mic } from 'lucide-react';
import { newId, items } from './data';
import type { State } from './state';
import { applyReport, reportChanges, reportEnd, reportProducts } from './reports';
import './storeReport.css';

interface SpeechInput {
  lang: string;
  start(): void;
  abort(): void;
  onresult: ((event: { results: { [index: number]: { [index: number]: { transcript: string } } } }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}
const voiceSupport = window as Window & { SpeechRecognition?: new () => SpeechInput; webkitSpeechRecognition?: new () => SpeechInput };
const sample = '周末学校开运动会，水和脉动多备点';
const fmt = (at: number) => new Date(at).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });

export function StoreReport({ state, commit }: { state: State; commit: (state: State) => void }) {
  const [text, setText] = useState('');
  const [preview, setPreview] = useState(false);
  const [delta, setDelta] = useState(1);
  const [end, setEnd] = useState('');
  const [message, setMessage] = useState('');
  const [listening, setListening] = useState(false);
  const mic = useRef<SpeechInput | null>(null);
  useEffect(() => () => {
    if (mic.current) { mic.current.onend = null; mic.current.onerror = null; mic.current.onresult = null; mic.current.abort(); }
  }, []);
  const edit = (value: string) => { setText(value); setMessage(''); setPreview(false); };
  const selected = reportProducts(text);
  const changes = reportChanges(state, selected, delta);
  const Speech = voiceSupport.SpeechRecognition ?? voiceSupport.webkitSpeechRecognition;
  const listen = () => {
    if (!Speech) return;
    if (listening) { mic.current?.abort(); return; }
    const input = new Speech();
    mic.current = input;
    input.lang = 'zh-CN';
    input.onresult = event => edit(event.results[0][0].transcript);
    input.onend = () => setListening(false);
    input.onerror = () => { setListening(false); setMessage('未收到语音，可使用键盘输入。'); };
    input.start();
    setListening(true);
  };
  const prepare = () => {
    if (!selected.length) { setMessage('请加上要调整的商品名，例如「矿泉水」「脉动」，也可以说「饮料」。'); return; }
    if (state.reports.some(memo => memo.text === text.trim() && memo.expiresAt > Date.now())) { setMessage('这条报备已生效，可在下方查看。'); return; }
    setDelta(/少|减|坏|修路|停电/.test(text) ? -1 : 1);
    setEnd(reportEnd(text).toLocaleDateString('sv-SE'));
    setPreview(true);
    setMessage('');
  };
  const today = new Date().toLocaleDateString('sv-SE');
  return <section className="store-report" aria-label="一句话报备">
    <label>店里有什么新情况？
      <textarea value={text} onChange={event => edit(event.target.value)} placeholder={sample} rows={2} />
    </label>
    <div className="report-tools"><button type="button" onClick={() => edit(sample)} className="button secondary small">用运动会示例</button>
      {Speech && <button type="button" onClick={listen} aria-pressed={listening} className="button secondary small"><Mic size={14}/>{listening ? '结束录音' : '语音输入'}</button>}
      <button type="button" disabled={!text.trim()} className="button primary small" onClick={prepare}>预览调整</button>
    </div>
    {preview && <div className="report-preview">
      <div className="report-options"><label>建议数量调整<select value={delta} onChange={event => setDelta(Number(event.target.value))}>
        {[-3,-2,-1,1,2,3].map(n => <option value={n} key={n}>{n > 0 ? '增加' : '减少'} {Math.abs(n)} 个采购单位</option>)}
      </select></label><label>有效至<input type="date" min={today} value={end} onChange={e => setEnd(e.target.value)} /></label></div>
      {changes.map(change => {
        const item = items.find(i => i.id === change.itemId)!;
        return <p key={item.id}><span>{item.name}{item.scene === 'holiday' && '（节日）'}</span><b>{change.before} → {change.after} {item.unit}</b></p>;
      })}
      {!changes.length && <small>相关商品目前没有可调整的采购数量。</small>}
      <button className="button primary small" disabled={!changes.length || !end || end < today} onClick={() => {
        const due = new Date(end + 'T23:59:59.999').getTime();
        commit(applyReport(state, { id: newId(), text: text.trim(), at: Date.now(), expiresAt: due, changes }));
        setText(''); setPreview(false); setMessage('已更新采购草稿，数量可在本次执行清单中查看。');
      }}>按这个调整</button>
    </div>}
    {message && <p role="status" className="report-notice">{message}</p>}
    {state.reports.slice(0, 3).map(memo => <div className="report-memo" key={memo.id}>
      <strong>{memo.text}</strong><small>{memo.expired || memo.expiresAt <= Date.now() ? '已到期' : '生效中'} · 至 {fmt(memo.expiresAt)}</small>
    </div>)}
  </section>;
}
