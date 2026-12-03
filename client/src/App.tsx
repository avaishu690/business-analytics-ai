import { ChatWindow } from './components/ChatWindow';
import { PlannerBadge } from './components/PlannerBadge';
import { useChat } from './hooks/useChat';
import { useDatasets } from './hooks/useDatasets';

export function App() {
  const { messages, isLoading, send, clear } = useChat();
  const { state: datasets, retry } = useDatasets();

  const lastMessage = messages.at(-1);
  const chatUnreachable =
    lastMessage?.role === 'assistant' && lastMessage.kind === 'error' && lastMessage.error.code === 'NETWORK_ERROR';
  const unreachable = datasets.status === 'unreachable' || chatUnreachable;
  const ready = datasets.status === 'ready' ? datasets.data : undefined;

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">
          <span className="brand-logo" aria-hidden="true">
            📊
          </span>
          <div>
            <h1>Conversational Data Analyst</h1>
            <p className="subtitle">Ask questions about onboarding, transactions, customers and branches</p>
          </div>
        </div>
        <div className="header-actions">
          <PlannerBadge planner={ready?.planner} />
          <button type="button" className="button ghost" onClick={clear} disabled={messages.length === 0 && !isLoading}>
            Clear conversation
          </button>
        </div>
      </header>

      {unreachable && (
        <div className="banner banner-error" role="alert">
          <span>
            API unreachable. Start the server with <code>npm run dev</code> (and seed it with <code>npm run db:seed</code>).
          </span>
          <button type="button" className="button small" onClick={retry}>
            Retry
          </button>
        </div>
      )}

      <ChatWindow
        messages={messages}
        isLoading={isLoading}
        suggestions={ready?.exampleQuestions ?? []}
        onSend={send}
      />
    </div>
  );
}
