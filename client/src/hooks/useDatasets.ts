import type { DatasetsResponse } from '@cda/shared';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';

type DatasetsState =
  | { status: 'loading' }
  | { status: 'ready'; data: DatasetsResponse }
  | { status: 'unreachable'; message: string };

export function useDatasets() {
  const [state, setState] = useState<DatasetsState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api
      .datasets(controller.signal)
      .then((response) => {
        setState(
          response.success
            ? { status: 'ready', data: response.data }
            : { status: 'unreachable', message: response.error.message },
        );
      })
      .catch(() => {
        // Aborted on unmount; nothing to do.
      });
    return () => controller.abort();
  }, [attempt]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  return { state, retry };
}
