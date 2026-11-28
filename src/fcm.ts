import { validateEvent } from './routing.js';
import type { GeoEvent } from './types.js';
import type { PublishTransport } from './transport.js';

export interface FcmDataMessage {
  topic: string;
  data: { geontfy: string };
}

export function toFcmMessage(topic: string, event: GeoEvent): FcmDataMessage {
  validateEvent(event);
  if (!/^[a-zA-Z0-9\-_.~%]{1,900}$/.test(topic)) throw new TypeError('invalid FCM topic');
  const data = { geontfy: JSON.stringify(event) };
  if (new TextEncoder().encode(JSON.stringify(data)).byteLength > 2048) {
    throw new RangeError('FCM topic data exceeds the conservative 2048-byte budget; send a reference to larger content');
  }
  return { topic, data };
}

export function fromFcmData(data: Record<string, string>): GeoEvent {
  if (typeof data.geontfy !== 'string' || new TextEncoder().encode(data.geontfy).byteLength > 2048) {
    throw new TypeError('missing or oversized geontfy data');
  }
  const event = JSON.parse(data.geontfy) as GeoEvent;
  validateEvent(event);
  return event;
}

export function createFcmTransport(send: (message: FcmDataMessage) => Promise<unknown>): PublishTransport {
  return { publish: (topic, event) => send(toFcmMessage(topic, event)) };
}
