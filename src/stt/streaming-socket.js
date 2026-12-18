import WebSocket from 'ws';

/**
 * Small helper for engines that stream natively over a WebSocket
 * (Deepgram, Gemini Live). It buffers audio until the upstream socket is
 * ready, sends it in ~100 ms chunks, and exposes a promise for the close.
 */
export class UpstreamSocket {
  constructor(url, { headers, chunkBytes = 3200, onOpen, onMessage, onError, encodeAudio }) {
    this.chunkBytes = chunkBytes; // 3200 bytes = 100 ms of 16 kHz PCM16
    this.encodeAudio = encodeAudio ?? ((buf) => buf);
    this.queue = [];
    this.pendingBytes = [];
    this.pendingLength = 0;
    this.ready = false;
    this.ws = new WebSocket(url, { headers });
    this.closed = new Promise((resolve) => this.ws.once('close', resolve));
    this.ws.on('open', () => onOpen?.(this));
    this.ws.on('message', (data, isBinary) => {
      let msg;
      try {
        msg = JSON.parse(data.toString('utf8'));
      } catch {
        return; // ignore anything that is not JSON
      }
      onMessage(msg, isBinary);
    });
    this.ws.on('error', (err) => onError(err));
    this.ws.on('unexpected-response', (_req, res) => {
      onError(new Error(`Upstream rejected the connection: HTTP ${res.statusCode}`));
    });
  }

  /** Mark the socket ready for audio and flush anything buffered. */
  markReady() {
    this.ready = true;
    for (const item of this.queue) this.ws.send(item);
    this.queue = [];
  }

  sendJson(obj) {
    this.#send(JSON.stringify(obj));
  }

  /** Buffer audio and send it in chunks of exactly `chunkBytes`. */
  writeAudio(buf) {
    this.pendingBytes.push(buf);
    this.pendingLength += buf.length;
    if (this.pendingLength < this.chunkBytes) return;
    const all = Buffer.concat(this.pendingBytes);
    let offset = 0;
    for (; offset + this.chunkBytes <= all.length; offset += this.chunkBytes) {
      this.#send(this.encodeAudio(all.subarray(offset, offset + this.chunkBytes)));
    }
    const rest = all.subarray(offset);
    this.pendingBytes = rest.length ? [rest] : [];
    this.pendingLength = rest.length;
  }

  /** Send whatever is buffered, even if it is shorter than a chunk. */
  flushAudio() {
    if (!this.pendingLength) return;
    const chunk = Buffer.concat(this.pendingBytes);
    this.pendingBytes = [];
    this.pendingLength = 0;
    this.#send(this.encodeAudio(chunk));
  }

  #send(payload) {
    if (this.ready && this.ws.readyState === WebSocket.OPEN) this.ws.send(payload);
    else this.queue.push(payload);
  }

  /** Close after `timeoutMs` at the latest. */
  async close(timeoutMs = 5000) {
    const timer = setTimeout(() => this.ws.terminate(), timeoutMs);
    if (this.ws.readyState === WebSocket.OPEN) this.ws.close(1000);
    else if (this.ws.readyState === WebSocket.CONNECTING) this.ws.terminate();
    await this.closed;
    clearTimeout(timer);
  }
}
