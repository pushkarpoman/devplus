/**
 * hooks/useRepoStatus.js
 *
 * Smart polling hook for analysis status.
 * Uses exponential backoff: polls frequently at first, then slows down.
 *
 * Performance optimization: avoids hammering the server for long-running jobs.
 * Intervals: 3s → 5s → 8s → 13s → 20s (Fibonacci-ish backoff)
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { reposApi } from '../services/api';

const INTERVALS = [3000, 5000, 8000, 13000, 20000];
const TERMINAL  = new Set(['completed', 'failed']);

export function useRepoStatus(repoId, initialStatus) {
  const [status, setStatus]   = useState(initialStatus);
  const [error,  setError]    = useState(null);
  const stepRef  = useRef(0);
  const timerRef = useRef(null);

  const poll = useCallback(async () => {
    if (!repoId || TERMINAL.has(status)) return;
    try {
      const data = await reposApi.status(repoId);
      setStatus(data.status);
      setError(null);
      if (TERMINAL.has(data.status)) return; // Stop polling
      // Advance interval step (capped at last entry)
      stepRef.current = Math.min(stepRef.current + 1, INTERVALS.length - 1);
      timerRef.current = setTimeout(poll, INTERVALS[stepRef.current]);
    } catch (err) {
      setError(err.message);
      timerRef.current = setTimeout(poll, INTERVALS[INTERVALS.length - 1]);
    }
  }, [repoId, status]);

  useEffect(() => {
    if (!repoId || TERMINAL.has(initialStatus)) return;
    stepRef.current  = 0;
    timerRef.current = setTimeout(poll, INTERVALS[0]);
    return () => clearTimeout(timerRef.current);
  }, [repoId]);

  return { status, error };
}
