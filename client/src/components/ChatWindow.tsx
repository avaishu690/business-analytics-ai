import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { ChatMessage } from '../hooks/useChat';
import { LoadingDots } from './LoadingDots';
import { MessageBubble } from './MessageBubble';

const MAX_LENGTH = 500;

interface ChatWindowProps {
  messages: ChatMessage[];
  isLoading: boolean;
  suggestions: string[];
  onSend: (question: string) => void;
}

export function ChatWindow({ messages, isLoading, suggestions, onSend }: ChatWindowProps) {
  const [draft, setDraft] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, isLoading]);

  const submit = (question: string) => {
    if (question.trim().length < 3 || isLoading) return;
    onSend(question);
    setDraft('');
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit(draft);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit(draft);
    }
  };

  return (
    <main className="chat">
      <div className="messages" aria-live="polite">
        {messages.length === 0 && (
          <div className="empty-state">
            <h2>What would you like to know?</h2>
            <p>Answers are computed from the database. The AI only picks what to measure; it never writes SQL.</p>
          </div>
        )}
        {messages.map((message) => (
          <MessageBubble key={message.id} message={message} onAsk={submit} />
        ))}
        {isLoading && (
          <div className="bubble-row assistant">
            <div className="bubble assistant-bubble">
              <LoadingDots />
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {suggestions.length > 0 && (
        <div className={`chips ${messages.length > 0 ? 'compact' : ''}`} aria-label="Suggested questions">
          {suggestions.map((q) => (
            <button key={q} type="button" className="chip" onClick={() => submit(q)} disabled={isLoading}>
              {q}
            </button>
          ))}
        </div>
      )}

      <form className="composer" onSubmit={handleSubmit}>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask a question, e.g. Which branches have the highest rejection rate?"
          maxLength={MAX_LENGTH}
          rows={2}
          aria-label="Your question"
        />
        <div className="composer-side">
          <span className="char-count">
            {draft.length}/{MAX_LENGTH}
          </span>
          <button type="submit" className="button primary" disabled={isLoading || draft.trim().length < 3}>
            Ask
          </button>
        </div>
      </form>
    </main>
  );
}
