import type { ChatMessage } from '../hooks/useChat';
import { ErrorBubble } from './ErrorBubble';

interface MessageBubbleProps {
  message: ChatMessage;
  onAsk: (question: string) => void;
}

export function MessageBubble({ message, onAsk }: MessageBubbleProps) {
  if (message.role === 'user') {
    return (
      <div className="bubble-row user">
        <div className="bubble user-bubble">{message.text}</div>
      </div>
    );
  }
  return (
    <div className="bubble-row assistant">
      <div className={`bubble assistant-bubble ${message.kind === 'error' ? 'error-bubble' : 'result-bubble'}`}>
        {message.kind === 'error' ? <ErrorBubble error={message.error} onAsk={onAsk} /> : <p className="answer">{message.result.answer}</p>}
      </div>
    </div>
  );
}
