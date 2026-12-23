// Verbindung zweier Geräte ohne Server: WebRTC-Datenkanal, die Verbindungsdaten
// wandern per QR-Code oder Text von Handy zu Handy.
import qrcode from 'qrcode-generator';
import jsQR from 'jsqr';
import { idle, type PadInput } from './sim';

const b64 = (s: string) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const un64 = (s: string) => atob(s.replace(/-/g, '+').replace(/_/g, '/'));

/** SDP auf das Nötigste eindampfen, damit der QR-Code gut lesbar bleibt */
function pack(d: RTCSessionDescription) {
  const g = (r: RegExp) => d.sdp.match(r)?.[1] ?? '';
  const fp = g(/a=fingerprint:sha-256 ([0-9A-F:]+)/i).split(':').map((h) => String.fromCharCode(parseInt(h, 16))).join('');
  const seen = new Set<string>();
  const cands = [...d.sdp.matchAll(/a=candidate:\S+ 1 udp (\d+) (\S+) (\d+) typ (host|srflx)/gi)]
    .map((m) => `${m[4][0]}${m[2]}|${m[3]}`).filter((c) => !seen.has(c) && seen.add(c)).slice(0, 6);
  return b64([d.type[0], g(/a=mid:(\S+)/), g(/a=ice-ufrag:(\S+)/), g(/a=ice-pwd:(\S+)/), btoa(fp), ...cands].join('\n'));
}
function unpack(code: string): RTCSessionDescriptionInit {
  const m = code.match(/#j=([\w-]+)/);
  const [t, mid, ufrag, pwd, fp, ...cands] = un64((m ? m[1] : code).trim()).split('\n');
  if (!pwd || !fp) throw new Error('Code unvollständig');
  const hex = [...atob(fp)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()).join(':');
  const sdp = [
    'v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0', `a=group:BUNDLE ${mid}`, 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, `a=fingerprint:sha-256 ${hex}`, `a=setup:${t === 'o' ? 'actpass' : 'active'}`, `a=mid:${mid}`,
    'a=sctp-port:5000', 'a=max-message-size:262144',
    ...cands.map((c, i) => {
      const [ip, port] = c.slice(1).split('|'), h = c[0] === 'h';
      return `a=candidate:${i + 1} 1 udp ${(h ? 2113937151 : 1677729535) - i} ${ip} ${port} typ ${h ? 'host' : 'srflx raddr 0.0.0.0 rport 0'}`;
    }), '',
  ].join('\r\n');
  return { type: t === 'o' ? 'offer' : 'answer', sdp };
}

export interface StartMsg { t: 'start'; mission: number; stage: number; mode: number; seed: number }
type Msg = StartMsg | { t: 'bye' } | { t: 'sum'; tick: number; sum: number };

export class Link {
  private pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  private fast: RTCDataChannel;
  private ctl: RTCDataChannel;
  onOpen = () => {}; onClose = () => {}; onMsg = (_: Msg) => {}; onData = (_: ArrayBuffer) => {};
  private open = false; private done = false;

  constructor(readonly host: boolean) {
    this.fast = this.pc.createDataChannel('f', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    this.ctl = this.pc.createDataChannel('c', { negotiated: true, id: 2 });
    this.fast.binaryType = 'arraybuffer';
    this.fast.onmessage = (e) => this.onData(e.data);
    this.ctl.onmessage = (e) => { const m = JSON.parse(e.data) as Msg; if (m.t === 'bye') this.lost(); else this.onMsg(m); };
    const ready = () => { if (!this.open && this.fast.readyState === 'open' && this.ctl.readyState === 'open') { this.open = true; this.onOpen(); } };
    this.fast.onopen = ready; this.ctl.onopen = ready;
    this.ctl.onclose = () => this.lost();
    this.pc.onconnectionstatechange = () => { if (this.pc.connectionState === 'failed') this.lost(); };
  }
  private lost() { if (!this.done) { this.done = true; this.pc.close(); this.onClose(); } }
  private async gathered() {
    if (this.pc.iceGatheringState !== 'complete') await new Promise<void>((r) => {
      const t = setTimeout(r, 2500); // ohne Internet antwortet der STUN-Server nie
      this.pc.addEventListener('icegatheringstatechange', () => { if (this.pc.iceGatheringState === 'complete') { clearTimeout(t); r(); } });
    });
    return pack(this.pc.localDescription!);
  }
  async offer() { await this.pc.setLocalDescription(await this.pc.createOffer()); return this.gathered(); }
  async answer(code: string) {
    await this.pc.setRemoteDescription(unpack(code));
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    return this.gathered();
  }
  async accept(code: string) { await this.pc.setRemoteDescription(unpack(code)); }
  send(m: Msg) { if (this.ctl.readyState === 'open') this.ctl.send(JSON.stringify(m)); }
  raw(b: Uint8Array<ArrayBuffer>) { if (this.fast.readyState === 'open') this.fast.send(b); }
  close() { this.send({ t: 'bye' }); this.done = true; setTimeout(() => this.pc.close(), 150); }
}

const DELAY = 4;
/** Gleichschritt: beide Geräte rechnen dieselbe Simulation mit denselben Eingaben. */
export class Lockstep {
  private tick = 0; private mine: PadInput[] = []; private theirs = new Map<number, PadInput>();
  private acked = 0; private got = DELAY; private sums = new Map<number, number>();
  stalled = 0;
  onDesync = () => {};
  constructor(private link: Link) {
    for (let i = 0; i < DELAY; i++) { this.mine.push(idle()); this.theirs.set(i, idle()); }
    link.onData = (b) => this.receive(b);
  }
  private receive(b: ArrayBuffer) {
    const v = new DataView(b), ack = v.getUint32(0), start = v.getUint32(4), n = v.getUint8(8);
    this.acked = Math.max(this.acked, ack);
    for (let i = 0; i < n; i++) {
      const o = 9 + i * 4;
      if (start + i >= this.tick) this.theirs.set(start + i, { col: v.getUint8(o), cyc: v.getInt8(o + 1), aux: v.getInt8(o + 2), btn: v.getUint8(o + 3) });
    }
    while (this.theirs.has(this.got)) this.got++;
  }
  private flush() {
    const start = Math.max(this.acked, this.mine.length - 60), n = this.mine.length - start;
    const v = new DataView(new ArrayBuffer(9 + n * 4));
    v.setUint32(0, this.got); v.setUint32(4, start); v.setUint8(8, n);
    for (let i = 0; i < n; i++) { const m = this.mine[start + i], o = 9 + i * 4; v.setUint8(o, m.col); v.setInt8(o + 1, m.cyc); v.setInt8(o + 2, m.aux); v.setUint8(o + 3, m.btn); }
    this.link.raw(new Uint8Array(v.buffer as ArrayBuffer));
  }
  /** Liefert die Eingaben für den nächsten Schritt oder null, wenn noch gewartet werden muss. */
  next(read: () => PadInput): [PadInput, PadInput] | null {
    const r = this.theirs.get(this.tick);
    if (!r) { this.stalled++; this.flush(); return null; }
    this.stalled = 0;
    const m = this.mine[this.tick];
    this.theirs.delete(this.tick); this.tick++;
    this.mine.push(read()); this.flush();
    return this.link.host ? [m, r] : [r, m];
  }
  after(sum: () => number) {
    if (this.tick % 300 === 0) { const s = sum(); this.check(this.tick, s); this.link.send({ t: 'sum', tick: this.tick, sum: s }); }
  }
  check(tick: number, sum: number) {
    const o = this.sums.get(tick);
    if (o === undefined) this.sums.set(tick, sum);
    else { this.sums.delete(tick); if (o !== sum) this.onDesync(); }
  }
}

export function drawQR(c: HTMLCanvasElement, text: string) {
  const q = qrcode(0, 'L'); q.addData(text); q.make();
  const n = q.getModuleCount(), s = Math.max(3, Math.floor(560 / (n + 8)));
  c.width = c.height = (n + 8) * s;
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect((x + 4) * s, (y + 4) * s, s, s);
}

export async function openCamera(): Promise<MediaStream | null> {
  try { return await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } }); } catch { return null; }
}
/** Sucht im Kamerabild nach einem QR-Code, bis einer gefunden oder abgebrochen wird. */
export function scan(video: HTMLVideoElement, stream: MediaStream, found: (s: string) => void) {
  let live = true;
  video.srcObject = stream; video.play().catch(() => {});
  const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true })!;
  const loop = () => {
    if (!live) return;
    if (video.videoWidth) {
      const k = Math.min(1, 900 / video.videoWidth); c.width = video.videoWidth * k; c.height = video.videoHeight * k;
      g.drawImage(video, 0, 0, c.width, c.height);
      const r = jsQR(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: 'dontInvert' });
      if (r?.data) { stop(); found(r.data); return; }
    }
    setTimeout(loop, 120);
  };
  const stop = () => { live = false; stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; };
  loop();
  return stop;
}
