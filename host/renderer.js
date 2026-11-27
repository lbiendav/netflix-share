'use strict';

const params = window.wp.params;
const room = params.room;
const port = params.port;
const watchUrl = params.url;
const wsUrl = `ws://127.0.0.1:${port}/ws?room=${encodeURIComponent(room)}&role=host`;

const grid = document.getElementById('grid');
const statusEl = document.getElementById('status');
const startBtn = document.getElementById('start');
const shareEl = document.getElementById('share');
const urlEl = document.getElementById('url');

let socket = null;
let peer = null;
let stream = null;
let selectedId = null;
let pendingCandidates = [];
let retryTimer = null;

// Chất lượng: trần bitrate video/audio và fps. H.264 được ưu tiên vì máy khách thường
// giải mã bằng phần cứng, và với nội dung phim thì H.264 cho chất lượng/bit tốt hơn VP8.
const VIDEO_BITRATE = 18_000_000;
const AUDIO_BITRATE = 192_000;
const VIDEO_FPS = 30;

function setStatus(text, kind) {
  statusEl.className = kind || '';
  statusEl.innerHTML = `<span class="dot${kind === 'live' ? ' live' : ''}"></span>${text}`;
}

function describe(error) {
  if (!error) return 'lỗi không rõ';
  if (error.name === 'NotAllowedError') return 'quyền chia sẻ bị từ chối';
  return error.message || String(error);
}

async function loadSources() {
  grid.innerHTML = '<div class="muted">đang quét cửa sổ…</div>';
  const sources = await window.wp.listSources();
  grid.innerHTML = '';
  if (!sources.length) {
    grid.innerHTML = '<div class="muted">không thấy cửa sổ nào</div>';
    return;
  }
  for (const source of sources) {
    const card = document.createElement('button');
    card.className = 'card' + (source.id === selectedId ? ' selected' : '');
    card.title = source.name;
    const img = document.createElement('img');
    img.alt = '';
    if (source.thumbnail) img.src = source.thumbnail;
    const label = document.createElement('span');
    label.textContent = (source.kind === 'screen' ? '🖥 ' : '🪟 ') + source.name;
    card.append(img, label);
    card.addEventListener('click', async () => {
      const ok = await window.wp.selectSource(source.id);
      if (!ok) return;
      selectedId = source.id;
      for (const el of grid.querySelectorAll('.card.selected')) el.classList.remove('selected');
      card.classList.add('selected');
      startBtn.disabled = false;
      setStatus('đã chọn nguồn — bấm Bắt đầu chia sẻ');
    });
    grid.append(card);
  }
}

function send(message) {
  if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function closePeer() {
  if (peer) {
    try { peer.close(); } catch {}
    peer = null;
  }
  pendingCandidates = [];
}

async function ensureStream() {
  if (stream && stream.getTracks().some((t) => t.readyState === 'live')) return stream;
  stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 30, max: 30 } },
    audio: true,
  });
  const [video] = stream.getVideoTracks();
  if (video) video.contentHint = 'detail';
  const [audio] = stream.getAudioTracks();
  if (audio) audio.contentHint = 'music';
  stream.getTracks().forEach((track) => {
    track.addEventListener('ended', () => {
      window.wp.log('capture ended');
      setStatus('nguồn đã dừng', 'error');
      closePeer();
      shareEl.classList.remove('on');
    });
  });
  window.wp.started();
  return stream;
}

function preferVideoCodecs(pc) {
  if (typeof RTCRtpSender.getCapabilities !== 'function') return;
  const caps = RTCRtpSender.getCapabilities('video');
  if (!caps || !caps.codecs) return;
  const order = ['video/h264', 'video/vp9', 'video/vp8'];
  const ranked = [];
  for (const mime of order) {
    for (const codec of caps.codecs) {
      if (String(codec.mimeType).toLowerCase() === mime) ranked.push(codec);
    }
  }
  for (const codec of caps.codecs) {
    if (!ranked.includes(codec)) ranked.push(codec);
  }
  for (const transceiver of pc.getTransceivers()) {
    try { transceiver.setCodecPreferences(ranked); } catch {}
  }
}

async function applySenderQuality(sender, kind) {
  const params = sender.getParameters();
  if (!params.encodings || !params.encodings.length) params.encodings = [{}];
  const encoding = params.encodings[0];
  encoding.priority = 'high';
  encoding.networkPriority = 'high';
  if (kind === 'video') {
    encoding.maxBitrate = VIDEO_BITRATE;
    encoding.maxFramerate = VIDEO_FPS;
    encoding.scaleResolutionDownBy = 1;
    params.degradationPreference = 'maintain-resolution';
  } else {
    encoding.maxBitrate = AUDIO_BITRATE;
  }
  await sender.setParameters(params).catch((err) => window.wp.log(`setParameters ${kind}: ${err.message}`));
}

async function makeOffer() {
  closePeer();
  window.wp.log('offer: begin');
  const media = await ensureStream();
  window.wp.log(`offer: stream ${media.getTracks().map((t) => `${t.kind}:${t.readyState}`).join(',')}`);
  const pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });

  for (const track of media.getTracks()) {
    const sender = pc.addTrack(track, media);
    await applySenderQuality(sender, track.kind);
  }
  preferVideoCodecs(pc);
  window.wp.log('offer: tracks added');

  pc.onicecandidate = ({ candidate }) => send({ type: 'ice', candidate });
  pc.onconnectionstatechange = () => {
    const state = pc.connectionState;
    if (state === 'connected') setStatus('đang phát — người xem đã kết nối', 'live');
    if (state === 'failed' || state === 'disconnected') {
      setStatus('mất kết nối với người xem', 'error');
      closePeer();
    }
  };

  const offer = await pc.createOffer();
  window.wp.log('offer: created');
  await pc.setLocalDescription(offer);
  window.wp.log('offer: local set');
  send({ type: 'offer', sdp: pc.localDescription });
  window.wp.log('offer: sent');
  peer = pc;
  setStatus('chờ người xem mở link…');
}

async function connect() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  socket = new WebSocket(wsUrl);

  socket.addEventListener('open', () => window.wp.log('signaling connected'));
  socket.addEventListener('close', () => {
    setStatus('mất relay, đang thử lại…', 'error');
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, 2000);
  });
  socket.addEventListener('error', () => {});
  socket.addEventListener('message', async (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    window.wp.log(`signal: ${message.type}`);

    if (message.type === 'hello') {
      if (message.peerPresent) await makeOffer().catch((err) => { window.wp.log(`offer failed: ${err.message}`); setStatus(describe(err), 'error'); });
      return;
    }
    if (message.type === 'guest-joined') {
      await makeOffer().catch((err) => { window.wp.log(`offer failed: ${err.message}`); setStatus(describe(err), 'error'); });
      return;
    }
    if (message.type === 'answer' && peer) {
      await peer.setRemoteDescription(message.sdp).catch(() => {});
      for (const candidate of pendingCandidates) await peer.addIceCandidate(candidate).catch(() => {});
      pendingCandidates = [];
      return;
    }
    if (message.type === 'ice' && message.candidate) {
      if (peer && peer.remoteDescription) await peer.addIceCandidate(message.candidate).catch(() => {});
      else pendingCandidates.push(message.candidate);
      return;
    }
    if (message.type === 'guest-left') {
      closePeer();
      setStatus('người xem đã rời — chờ kết nối mới');
      return;
    }
    if (message.type === 'replaced') {
      socket.close();
    }
  });
}

async function startSharing() {
  if (!selectedId) return;
  startBtn.disabled = true;
  shareEl.classList.add('on');
  urlEl.textContent = watchUrl;
  try {
    await ensureStream();
    await connect();
    setStatus('đang phát — chờ người xem mở link');
  } catch (error) {
    setStatus(describe(error), 'error');
    startBtn.disabled = false;
  }
}

startBtn.addEventListener('click', startSharing);
document.getElementById('refresh').addEventListener('click', loadSources);
document.getElementById('copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText(watchUrl);
  document.getElementById('hint').textContent = 'đã copy';
  setTimeout(() => (document.getElementById('hint').textContent = ''), 1500);
});
document.getElementById('open').addEventListener('click', () => window.wp.openExternal(watchUrl));

// Tự chọn nguồn khi chạy với --auto=<từ khoá>: main đã đặt nguồn, renderer chỉ cần bắt đầu.
window.wp.onAutoStart(async () => {
  selectedId = 'auto';
  await startSharing();
});

window.wp.onChromeRendering(({ hardware }) => {
  const warn = document.getElementById('warn');
  if (hardware) {
    warn.textContent = 'Chrome đang bật tăng tốc phần cứng. Khung phim sẽ đen với Netflix — đóng hẳn Chrome rồi chạy launch.ps1 (hoặc tắt trong chrome://settings/system).';
    warn.classList.add('on');
  } else {
    warn.classList.remove('on');
  }
});

loadSources();
