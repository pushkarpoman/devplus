/**
 * hooks/useDebounce.js
 *
 * Performance optimization: debounces a value by a given delay.
 * Used to prevent excessive re-renders / API calls on rapid input changes.
 *
 * Usage:
 *   const debouncedSearch = useDebounce(searchTerm, 350);
 *   // debouncedSearch only updates 350ms after the user stops typing
 */
import { useState, useEffect } from 'react';

export function useDebounce(value, delayMs = 300) {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedValue(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debouncedValue;
}
