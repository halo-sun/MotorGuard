import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase, supabaseUrl } from '../lib/supabase';
import type { Reading, User } from '../types';
import { useAuth } from './AuthContext';

// Create context without type parameters - TypeScript will infer
const InternalRealtimeContext = createContext({
  state: 'disconnected' as SocketState,
  lastEvent: null as RealtimeEvent | null,
  lastReading: null as Reading | null,
});

const PublicRealtimeContext = createContext({
  state: 'disconnected' as SocketState,
  lastEvent: null as RealtimeEvent | null,
  lastReading: null as Reading | null,
});

export type SocketState = 'connecting' | 'connected' | 'disconnected';

export interface RealtimeEvent {
  type: string;
  payload: unknown;
  at: number;
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user, token } = useAuth();
  const [state, setState] = useState<SocketState>('disconnected');
  const [lastEvent, setLastEvent] = useState<RealtimeEvent | null>(null);
  const [lastReading, setLastReading] = useState<Reading | null>(null);
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!user) {
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
      setState('disconnected');
      return;
    }

    // Connect to Supabase Realtime via WebSocket
    const ws = new WebSocket(`${supabaseUrl?.replace('https://', 'wss://')}/realtime`);

    ws.onopen = () => {
      setState('connected');
    };

    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      // Handle incoming realtime messages from simulation
      if (data?.type === 'telemetry:new' && data?.payload?.reading) {
        setLastReading(data.payload.reading as Reading);
      } else if (data?.type === 'realtime:change') {
        setLastEvent({ type: 'realtime:change', payload: data, at: Date.now() });
      }
    };

    ws.onclose = () => {
      setState('disconnected');
      // Attempt reconnection after delay
      setTimeout(() => {
        if (state !== 'connected') {
          // Re-run the effect to recreate the WebSocket
        }
      }, 5000);
    };

    ws.onerror = () => setState('disconnected');

    socketRef.current = ws;

    return () => {
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
    };
  }, [user, token]);

  const internalValue = useMemo(() => ({
    state,
    lastEvent,
    lastReading,
  }), [state, lastEvent, lastReading]);

  const publicValue = useMemo(() => ({
    state,
    lastEvent,
    lastReading,
  }), [state, lastEvent, lastReading]);

  return (
    <InternalRealtimeContext.Provider value={internalValue}>
      <PublicRealtimeContext.Provider value={publicValue}>{children}</PublicRealtimeContext.Provider>
    </InternalRealtimeContext.Provider>
  );
}

export function useRealtime(): {
  state: SocketState;
  lastEvent: RealtimeEvent | null;
  lastReading: Reading | null;
} {
  return useContext(PublicRealtimeContext);
}

export function useRealtimeInternal() {
  return useContext(InternalRealtimeContext);
}