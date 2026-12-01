const enc = new TextEncoder();
const dec = new TextDecoder();

function encodeUtf8String(str: string): number[] {
  const bytes = enc.encode(str);
  return [(bytes.length >> 8) & 0xff, bytes.length & 0xff, ...bytes];
}

function encodeRemainingLength(len: number): number[] {
  const out: number[] = [];
  let x = len;
  do {
    let digit = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) digit |= 0x80;
    out.push(digit);
  } while (x > 0);
  return out;
}

function buildPacket(firstByte: number, body: number[]): Uint8Array {
  return new Uint8Array([firstByte, ...encodeRemainingLength(body.length), ...body]);
}

export interface SimpleMqttClient {
  subscribe: (topic: string) => void;
  publish: (topic: string, payload: string, retain?: boolean) => void;
  onMessage: (cb: (topic: string, payload: string) => void) => void;
  onStatus: (cb: (connected: boolean) => void) => void;
  close: () => void;
}

const BROKER_URLS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];

export function createSimpleMqttClient(): SimpleMqttClient {
  let ws: WebSocket | null = null;
  let closed = false;
  let connected = false;
  let brokerIdx = 0;
  let packetId = 1;
  let pingTimer: number | null = null;
  let reconnectTimer: number | null = null;
  let rxBuffer = new Uint8Array(0);

  const subscriptions = new Set<string>();
  const pendingPublishes: Array<{ topic: string; payload: string; retain: boolean }> = [];
  const messageHandlers = new Set<(topic: string, payload: string) => void>();
  const statusHandlers = new Set<(ok: boolean) => void>();

  const setConnected = (ok: boolean) => {
    connected = ok;
    statusHandlers.forEach((cb) => cb(ok));
  };

  const sendRaw = (data: Uint8Array) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(data);
    }
  };

  const sendSubscribe = (topic: string) => {
    const pid = packetId++;
    if (packetId > 65530) packetId = 1;
    const body = [(pid >> 8) & 0xff, pid & 0xff, ...encodeUtf8String(topic), 0x00];
    sendRaw(buildPacket(0x82, body));
  };

  const sendPublish = (topic: string, payload: string, retain: boolean) => {
    const firstByte = retain ? 0x31 : 0x30;
    const payloadBytes = enc.encode(payload);
    const body = [...encodeUtf8String(topic), ...payloadBytes];
    sendRaw(buildPacket(firstByte, body));
  };

  const processRxBuffer = () => {
    while (rxBuffer.length >= 2) {
      let multiplier = 1;
      let remLen = 0;
      let offset = 1;
      let hasFullHeader = false;

      for (let i = 0; i < 4; i++) {
        if (offset >= rxBuffer.length) return;
        const encodedByte = rxBuffer[offset++];
        remLen += (encodedByte & 0x7f) * multiplier;
        if ((encodedByte & 0x80) === 0) {
          hasFullHeader = true;
          break;
        }
        multiplier *= 128;
      }

      if (!hasFullHeader) return;
      const totalLen = offset + remLen;
      if (rxBuffer.length < totalLen) return;

      const firstByte = rxBuffer[0];
      const packetType = firstByte >> 4;
      const body = rxBuffer.subarray(offset, totalLen);
      rxBuffer = rxBuffer.subarray(totalLen);

      if (packetType === 2) {
        // CONNACK
        if (body.length >= 2 && body[1] === 0) {
          setConnected(true);
          subscriptions.forEach((t) => sendSubscribe(t));
          while (pendingPublishes.length > 0) {
            const item = pendingPublishes.shift()!;
            sendPublish(item.topic, item.payload, item.retain);
          }
        }
      } else if (packetType === 3) {
        // PUBLISH
        const qos = (firstByte >> 1) & 0x03;
        if (body.length >= 2) {
          const topicLen = (body[0] << 8) | body[1];
          let pos = 2;
          const topic = dec.decode(body.subarray(pos, pos + topicLen));
          pos += topicLen;
          if (qos > 0) pos += 2; // skip packet id
          const msg = dec.decode(body.subarray(pos));
          messageHandlers.forEach((cb) => cb(topic, msg));
        }
      }
    }
  };

  const connect = () => {
    if (closed) return;
    const url = BROKER_URLS[brokerIdx % BROKER_URLS.length];
    try {
      ws = new WebSocket(url, 'mqtt');
      ws.binaryType = 'arraybuffer';
    } catch {
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      if (closed) return;
      rxBuffer = new Uint8Array(0);
      const clientId = `sh2_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const body = [
        ...encodeUtf8String('MQTT'),
        0x04, // MQTT 3.1.1
        0x02, // Clean session
        0x00,
        0x1e, // Keep alive 30s
        ...encodeUtf8String(clientId),
      ];
      sendRaw(buildPacket(0x10, body));

      if (pingTimer) window.clearInterval(pingTimer);
      pingTimer = window.setInterval(() => {
        if (connected) {
          sendRaw(new Uint8Array([0xc0, 0x00]));
        }
      }, 20000);
    };

    ws.onmessage = (ev) => {
      if (!(ev.data instanceof ArrayBuffer)) return;
      const chunk = new Uint8Array(ev.data);
      const merged = new Uint8Array(rxBuffer.length + chunk.length);
      merged.set(rxBuffer, 0);
      merged.set(chunk, rxBuffer.length);
      rxBuffer = merged;
      processRxBuffer();
    };

    ws.onclose = () => {
      setConnected(false);
      if (pingTimer) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
      if (!closed) {
        brokerIdx++;
        scheduleReconnect();
      }
    };

    ws.onerror = () => {
      // onclose will handle reconnect
    };
  };

  const scheduleReconnect = () => {
    if (closed || reconnectTimer) return;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, 1800);
  };

  connect();

  return {
    subscribe(topic: string) {
      subscriptions.add(topic);
      if (connected) sendSubscribe(topic);
    },
    publish(topic: string, payload: string, retain = false) {
      if (connected) {
        sendPublish(topic, payload, retain);
      } else {
        if (pendingPublishes.length > 20) pendingPublishes.shift();
        pendingPublishes.push({ topic, payload, retain });
      }
    },
    onMessage(cb) {
      messageHandlers.add(cb);
    },
    onStatus(cb) {
      statusHandlers.add(cb);
      cb(connected);
    },
    close() {
      closed = true;
      setConnected(false);
      if (pingTimer) window.clearInterval(pingTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      try {
        ws?.close();
      } catch {
        // ignore
      }
    },
  };
}
