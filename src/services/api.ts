import type { RoomAdmission, UserProfile } from '../types/auction';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:4000';

type HttpMethod = 'GET' | 'POST';

interface RequestOptions {
  method?: HttpMethod;
  body?: Record<string, unknown>;
}

export const warmupServer = async () => {
  await fetch(`${API_BASE}/ping`, {
    method: 'GET',
    keepalive: true,
  }).catch(() => undefined);
};

const request = async <T>(path: string, options: RequestOptions = {}) => {
  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    throw new Error(errorBody.message || 'Request failed');
  }

  return (await response.json()) as T;
};

export const createServerApi = (payload: Record<string, unknown>) =>
  request<RoomAdmission>('/api/server/create', { method: 'POST', body: payload });

export const joinServerApi = (payload: Record<string, unknown>) =>
  request<RoomAdmission>('/api/server/join', { method: 'POST', body: payload });

export const continueAuctionApi = (code: string) =>
  request<RoomAdmission & Pick<UserProfile, 'role'>>('/api/server/continue', {
    method: 'POST',
    body: { code },
  });

export const lookupRoomApi = (serverId: string, serverPassword: string) =>
  request<{ colors: string[]; teamNames: string[] }>('/api/server/lookup', {
    method: 'POST',
    body: { serverId, serverPassword },
  });
