// Minimal WebSocket signaling + WebRTC peer manager
export type SignalHandler = (type: string, payload: any, from?: string) => void;

export class SignalingClient {
  ws: WebSocket | null = null;
  id: string | null = null;
  room: string | null = null;
  handlers: SignalHandler[] = [];
  peers: Map<string, RTCPeerConnection> = new Map();
  dataChannels: Map<string, RTCDataChannel> = new Map();

  constructor(public url = 'ws://localhost:8888') {}

  connect() {
    this.ws = new WebSocket(this.url);
    this.ws.onopen = () => {
      console.log('signaling connected');
      for (const h of this.handlers) h('connected', null, this.id ?? undefined);
    };
    this.ws.onmessage = (ev) => this._onMessage(ev.data);
    this.ws.onerror = (ev) => {
      console.warn('signaling ws error', ev);
      for (const h of this.handlers) h('error', { err: ev }, this.id ?? undefined);
    };
    this.ws.onclose = (ev) => {
      console.log('signaling closed', ev);
      for (const h of this.handlers) h('closed', { code: ev.code, reason: ev.reason }, this.id ?? undefined);
    };
  }

  _onMessage(raw: any) {
    let msg: any;
    try { msg = JSON.parse(raw); } catch { return; }
    const { type } = msg;
    if (type === 'created' || type === 'joined') {
      this.id = msg.id;
      this.room = msg.room;
    }
    if (type === 'peer-joined') {
      this._handlePeerJoined(msg.id);
    }
    if (type === 'peer-left') {
      this._handlePeerLeft(msg.id);
    }
    if (type === 'signal') {
      const from = msg.from;
      const payload = msg.payload;
      this._handleSignal(from, payload);
    }
  }

  private _sendWhenReady(obj: any) {
    const msg = JSON.stringify(obj);
    if (!this.ws) {
      this.connect();
    }
    const ws = this.ws!;
    try {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(msg);
        return;
      }
      if (ws.readyState === WebSocket.CONNECTING) {
        const onopen = () => {
          try { ws.send(msg); } catch (e) { console.warn('send after open failed', e); }
          ws.removeEventListener('open', onopen);
        };
        ws.addEventListener('open', onopen);
        return;
      }
      // If CLOSED or CLOSING, attempt reconnect then send on open
      ws.addEventListener('open', () => {
        try { this.ws!.send(msg); } catch (e) { console.warn('send after reconnect failed', e); }
      }, { once: true });
    } catch (err) {
      console.warn('Failed to send message over signaling ws', err);
    }
  }

  // Create a room. If `room` is provided, suggest a room code to the server.
  createRoom(room?: string) {
    const payload: any = { type: 'create' };
    if (room) payload.room = room;
    this._sendWhenReady(payload);
  }

  joinRoom(code: string) {
    this._sendWhenReady({ type: 'join', room: code });
  }

  sendSignal(to: string, payload: any) {
    this._sendWhenReady({ type: 'signal', to, payload });
  }

  onMessage(h: SignalHandler) { this.handlers.push(h); }

  _handlePeerJoined(peerId: string) {
    // If we're the existing client, initiate connection
    // create peer connection and datachannel
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    const dc = pc.createDataChannel('rhythm');
    this._setupDataChannel(dc, peerId);
    this._setupPeer(pc, peerId);
    pc.createOffer().then((o) => pc.setLocalDescription(o).then(() => {
      const sdp = { type: o.type, sdp: o.sdp };
      this.sendSignal(peerId, { type: 'offer', sdp });
    })).catch((e) => console.warn('createOffer failed', e));
  }

  _handlePeerLeft(id: string) {
    const pc = this.peers.get(id);
    pc?.close();
    this.peers.delete(id);
    this.dataChannels.delete(id);
    for (const h of this.handlers) h('peer-left', { id }, id);
  }

  async _handleSignal(from: string, payload: any) {
    if (payload.type === 'offer') {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
      this._setupPeer(pc, from);
      pc.ondatachannel = (ev) => this._setupDataChannel(ev.channel, from);
      await pc.setRemoteDescription(payload.sdp);
      const ans = await pc.createAnswer();
      await pc.setLocalDescription(ans);
      const sdp = { type: ans.type, sdp: ans.sdp };
      this.sendSignal(from, { type: 'answer', sdp });
    } else if (payload.type === 'answer') {
      const pc = this.peers.get(from);
      if (!pc) return;
      await pc.setRemoteDescription(payload.sdp);
    } else if (payload.type === 'ice') {
      const pc = this.peers.get(from);
      if (pc) pc.addIceCandidate(payload.cand).catch(() => {});
    }
  }

  _setupPeer(pc: RTCPeerConnection, peerId: string) {
    this.peers.set(peerId, pc);
    pc.onicecandidate = (ev) => {
      if (ev.candidate) this.sendSignal(peerId, { type: 'ice', cand: ev.candidate });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        for (const h of this.handlers) h('peer-connected', { id: peerId }, peerId);
      }
    };
  }

  _setupDataChannel(dc: RTCDataChannel, peerId: string) {
    this.dataChannels.set(peerId, dc);
    dc.onopen = () => console.log('dc open', peerId);
    dc.onmessage = (ev) => {
      let d = null;
      try { d = JSON.parse(ev.data); } catch {}
      for (const h of this.handlers) h('data', d, peerId);
    };
  }

  broadcastData(obj: any) {
    const s = JSON.stringify(obj);
    for (const dc of this.dataChannels.values()) {
      if (dc.readyState === 'open') dc.send(s);
    }
  }
}
