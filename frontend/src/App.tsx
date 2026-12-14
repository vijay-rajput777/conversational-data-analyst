import { FormEvent, useEffect, useRef, useState } from 'react';
import { ApiCallError, askQuestion, getDatasets } from './api/client';
import { ResultView } from './components/ResultView';
import type { ChatMessage } from './types';

const MAX_LEN = 500;
let counter = 0;
const nextId = () => `m${++counter}`;

export function App() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const hasAnswer = messages.some((m) => m.role === 'assistant' && m.status === 'ok');

  useEffect(() => {
    void getDatasets()
      .then((r) => setSuggestions(r.data.suggestedQuestions))
      .catch(() => setSuggestions([]));
  }, []);
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [messages]);

  const send = async (raw: string) => {
    const question = raw.trim();
    if (busy) return;
    if (question.length < 3) return;
    // Context for follow-ups: the spec of the most recent successful answer.
    const lastOk = [...messages].reverse().find((m) => m.role === 'assistant' && m.status === 'ok');
    const previousSpec = lastOk && lastOk.role === 'assistant' && lastOk.status === 'ok' ? lastOk.data.spec : undefined;
    const loadingId = nextId();
    setInput('');
    setBusy(true);
    setMessages((m) => [...m, { id: nextId(), role: 'user', text: question }, { id: loadingId, role: 'assistant', status: 'loading' }]);
    const replace = (msg: ChatMessage) => setMessages((m) => m.map((x) => (x.id === loadingId ? msg : x)));
    try {
      const { data, meta } = await askQuestion(question, previousSpec);
      replace({ id: loadingId, role: 'assistant', status: 'ok', data, meta });
    } catch (err) {
      const error = err instanceof ApiCallError ? err.apiError : { code: 'UNKNOWN', message: 'Something unexpected happened.' };
      replace({ id: loadingId, role: 'assistant', status: 'error', error });
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(input);
  };

  return (
    <div className="app">
      <header>
        <div className="header-row">
          <h1>Conversational Data Analyst</h1>
          {messages.length > 0 && (
            <button type="button" className="btn btn-ghost" onClick={() => setMessages([])} disabled={busy}>New chat</button>
          )}
        </div>
        <p className="muted">Ask questions about onboarding applications, transactions and customers. Follow-ups like “what about Corporate?” refine the last answer.</p>
      </header>

      <main className="chat" aria-live="polite">
        {messages.length === 0 && (
          <div className="empty">
            <p>Try one of these:</p>
            <div className="chips">
              {suggestions.map((s) => <button key={s} className="chip" onClick={() => void send(s)} disabled={busy}>{s}</button>)}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.role}`}>
            {m.role === 'user' && <div className="bubble user">{m.text}</div>}
            {m.role === 'assistant' && m.status === 'loading' && <div className="bubble"><span className="dots">Analysing</span></div>}
            {m.role === 'assistant' && m.status === 'ok' && <div className="bubble wide"><ResultView data={m.data} meta={m.meta} /></div>}
            {m.role === 'assistant' && m.status === 'error' && (
              <div className="bubble error" role="alert">
                <strong>{m.error.message}</strong>
                {m.error.details && <ul>{m.error.details.map((d) => <li key={d}>{d}</li>)}</ul>}
                {m.error.suggestions && (
                  <div className="chips">
                    {m.error.suggestions.map((s) => <button key={s} className="chip" onClick={() => void send(s)} disabled={busy}>{s}</button>)}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </main>

      <form className="composer" onSubmit={onSubmit}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value.slice(0, MAX_LEN))}
          placeholder={hasAnswer ? 'Ask a follow-up, e.g. “what about Corporate?” or “now by region”' : 'Ask a question, e.g. “Which branches have the highest rejection rate?”'}
          aria-label="Your question"
          maxLength={MAX_LEN}
          disabled={busy}
        />
        <button className="btn" type="submit" disabled={busy || input.trim().length < 3}>{busy ? '…' : 'Ask'}</button>
      </form>
    </div>
  );
}
