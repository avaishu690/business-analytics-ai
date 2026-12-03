import type { ApiError, ChatResult } from '@cda/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, isAbortError } from '../api/client';

export type ChatMessage =
  | { id: string; role: 'user'; text: string }
  | { id: string; role: 'assistant'; kind: 'result'; result: ChatResult }
  | { id: string; role: 'assistant'; kind: 'error'; error: ApiError };

let nextId = 0;
const newId = () => `m${Date.now().toString(36)}-${(nextId += 1)}`;

export function useChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const send = useCallback(async (question: string) => {
    const text = question.trim();
    if (!text) return;

    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    setMessages((current) => [...current, { id: newId(), role: 'user', text }]);
    setIsLoading(true);
    try {
      const response = await api.chat(text, controller.signal);
      if (controller.signal.aborted) return;
      const reply: ChatMessage = response.success
        ? { id: newId(), role: 'assistant', kind: 'result', result: response.data }
        : { id: newId(), role: 'assistant', kind: 'error', error: response.error };
      setMessages((current) => [...current, reply]);
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) return;
      setMessages((current) => [
        ...current,
        { id: newId(), role: 'assistant', kind: 'error', error: { code: 'INTERNAL_ERROR', message: 'Unexpected client error.' } },
      ]);
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setIsLoading(false);
      }
    }
  }, []);

  const clear = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setIsLoading(false);
    setMessages([]);
  }, []);

  return { messages, isLoading, send, clear };
}
