importScripts('market-api.js', 'signal-engine.js', 'strategy.js', 'portfolio.js', 'replay.js');

let replay, timer;

function advance(count) {
  while (count-- > 0 && replay.now < replay.session.end) replay.step();
  if (replay.now === replay.session.end) {
    clearInterval(timer);
    timer = null;
  }
  postMessage({ type: 'frame', playing: !!timer, ...replay.snapshot() });
}

onmessage = async ({ data }) => {
  if (data.type === 'load') {
    let stage = 'Market Hours';
    try {
      replay = await loadDay(new RadarMarket.UpstoxApi(data.token), data.day, (label, count, total) => {
        stage = label;
        postMessage({ type: 'progress', label, count, total });
      });
      advance(0);
    } catch (err) {
      const message = err.status === 429 ? 'Upstox rate limit reached. Try again later.' :
        [401, 403].includes(err.status) ? 'Upstox denied historical access. Check your token.' :
        err.message?.startsWith('No ') ? err.message : 'Could not load ' + stage + ' from Upstox. Try Load Day again.';
      postMessage({ type: 'error', message });
    }
    return;
  }
  if (!replay) return;
  clearInterval(timer);
  timer = null;
  if (data.type === 'play') timer = setInterval(() => advance(1), 250);
  advance(data.type === 'finish' ? Infinity : data.type === 'step' ? 1 : 0);
};
