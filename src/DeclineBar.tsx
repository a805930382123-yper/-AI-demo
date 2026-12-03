import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { X } from 'lucide-react';
import './declineBar.css';

export interface DeclineRequest {
  title: string;
  reasons: readonly string[];
  selectedReason?: string;
  count?: number;
  isActive?: () => boolean;
  onReason: (reason: string) => void;
  onUndo: () => void;
}

interface Prompt extends DeclineRequest {
  token: number;
  manual: boolean;
  silent: boolean;
  answer?: string;
  closing?: boolean;
}
interface Session {
  current: Prompt | null;
  ignored: number;
  recentClicks: number[];
  muted: boolean;
}
const emptySession: Session = { current: null, ignored: 0, recentClicks: [], muted: false };
type Action =
  | { type: 'reset' }
  | { type: 'open'; token: number; request: DeclineRequest; manual: boolean; at: number }
  | { type: 'answer'; token: number; reason: string }
  | { type: 'dismiss' | 'undo' | 'finish'; token: number };

function sessionReducer(session: Session, action: Action): Session {
  const { current } = session;
  if (action.type === 'reset') return emptySession;
  // A replaced prompt counts once, even if its closing animation was still running.
  const unanswered = current && !current.closing && !current.answer && !current.manual && !current.silent;
  if (action.type === 'open') {
    const ignored = session.ignored + Number(!!unanswered && !action.manual);
    const recentClicks = session.recentClicks.filter(time => action.at - time <= 5000);
    if (!action.manual && action.request.count === undefined) recentClicks.push(action.at);
    const muted = session.muted || ignored >= 2 || recentClicks.length >= 3;
    return { ignored, recentClicks, muted,
      current: { ...action.request, token: action.token, manual: action.manual, silent: muted && !action.manual } };
  }
  if (!current || current.token !== action.token) return session;
  switch (action.type) {
    case 'answer':
      return { ...session, ignored: 0, recentClicks: [], current: { ...current, answer: action.reason } };
    case 'undo':
      return { ...session, current: null, recentClicks: [], ignored: 0 };
    case 'dismiss': {
      if (current.closing) return session;
      const ignored = session.ignored + Number(!!unanswered);
      return { ...session, ignored, muted: session.muted || ignored >= 2, current: { ...current, closing: true } };
    }
    case 'finish':
      return { ...session, current: null };
  }
}

export function useDeclinePrompt(scope: string) {
  const [session, dispatch] = useReducer(sessionReducer, emptySession);
  const token = useRef(0);
  useLayoutEffect(() => { dispatch({ type: 'reset' }); }, [scope]);
  useLayoutEffect(() => {
    const current = session.current;
    if (current?.isActive?.() === false) dispatch({ type: 'finish', token: current.token });
  });
  return {
    current: session.current, dispatch,
    open: (request: DeclineRequest, manual = false) => dispatch({ type: 'open', request, manual, token: ++token.current, at: Date.now() }),
    close: () => { if (session.current) dispatch({ type: 'dismiss', token: session.current.token }); },
    reset: () => dispatch({ type: 'reset' }),
  };
}

type PromptController = ReturnType<typeof useDeclinePrompt>;

function Notice({ current, dispatch }: { current: Prompt; dispatch: PromptController['dispatch'] }) {
  const { token, answer, closing, silent } = current;
  const [held, setHeld] = useState(false);
  const remaining = useRef(silent ? 2500 : 4500);
  useEffect(() => {
    if (held && !answer && !closing) return;
    const start = Date.now();
    const timeout = window.setTimeout(() => dispatch({ type: closing ? 'finish' : 'dismiss', token }),
      closing ? 140 : answer ? 250 : remaining.current);
    return () => {
      window.clearTimeout(timeout);
      if (!answer && !closing) remaining.current = Math.max(0, remaining.current - (Date.now() - start));
    };
  }, [dispatch, token, held, answer, closing]);

  return <section aria-label="跳过反馈" className={'decline-bar' + (closing ? ' leaving' : '')}
    onPointerEnter={event => { if (event.pointerType === 'mouse') setHeld(true); }}
    onPointerLeave={() => setHeld(false)}
    onPointerDown={event => { if (event.pointerType !== 'mouse') setHeld(true); }}
    onPointerUp={event => { if (event.pointerType !== 'mouse') setHeld(false); }}
    onPointerCancel={() => setHeld(false)}
    onKeyDown={event => { if (event.key === 'Escape') dispatch({ type: 'dismiss', token }); }}>
    <header>
      <strong role="status">{answer ? '已记下「' + answer + '」，下次建议会参考' : current.title}</strong>
      <button type="button" className="decline-undo" onClick={() => {
        if (current.isActive?.() !== false) current.onUndo();
        dispatch({ type: 'undo', token });
      }}>撤销</button>
      {!silent && <button type="button" className="decline-close" aria-label="关闭反馈" onClick={() => dispatch({ type: 'dismiss', token })}>
        <X size={15} aria-hidden="true" /></button>}
    </header>
    {!silent && <>
      <p>顺手点个原因，下次更准（可忽略）</p>
      <div className="decline-choices" role="group" aria-label="选择原因">
        {current.reasons.map(reason => <button type="button" key={reason} aria-pressed={(answer ?? current.selectedReason) === reason}
          disabled={!!answer || closing} onClick={() => {
            if (current.isActive?.() === false) { dispatch({ type: 'finish', token }); return; }
            current.onReason(reason);
            dispatch({ type: 'answer', token, reason });
          }}>{reason}</button>)}
      </div>
    </>}
  </section>;
}

export function DeclineBar({ prompt }: { prompt: PromptController }) {
  if (!prompt.current) return null;
  return <div className="decline-anchor"><Notice key={prompt.current.token} current={prompt.current} dispatch={prompt.dispatch} /></div>;
}
