import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useAuth } from './AuthContext';
import type { Reading } from '../types';

export type SocketState = 'connecting' | 'connected' | 'disconnected';

export interface RealtimeEvent {
  type: string;
  payload: unknown;
  at: number;
}

interface RealtimeContextValue {
  state: SocketState;
  lastEvent: RealtimeEvent | null;
  lastReading: Reading | null;
}

const RealtimeContext = createContext<RealtimeContextValue>({ state: 'disconnected', lastEvent: null, lastReading: null });

const SOCKET_URL = (import.meta.env.VITE_SOCKET_URL as string | undefined) ?? '';

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { token, user } = useAuth();
  const [state, setState] = useState<SocketState>('disconnected');
  const [lastEvent, setLastEvent] = useState<RealtimeEvent | null>(null);
  const [lastReading, setLastReading] = useState<Reading | null>(null);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    if (!user) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      setState('disconnected');
      return;
    }
    setState('connecting');
    const socket = io(SOCKET_URL || window.location.origin, {
      path: '/socket.io',
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnectionDelay: 1500,
      reconnectionDelayMax: 8000,
    });
    socketRef.current = socket;

    socket.on('connect', () => setState('connected'));
    socket.on('disconnect', () => setState('disconnected'));
    socket.on('connect_error', () => setState('disconnected'));

    const events = ['telemetry:new', 'condition:change', 'event:new', 'event:resolved', 'device:status', 'telegram:delivery', 'monitor:tick', 'simulation:tick'];
    for (const event of events) {
      socket.on(event, (payload: unknown) => {
        setLastEvent({ type: event, payload, at: Date.now() });
        if (event === 'telemetry:new') {
          const p = payload as { reading?: Reading } | null;
          if (p && p.reading) setLastReading(p.reading);
        }
      });
    }

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token, user]);

  const value = useMemo(() => ({ state, lastEvent, lastReading }), [state, lastEvent, lastReading]);
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): RealtimeContextValue {
  return useContext(RealtimeContext);
}
