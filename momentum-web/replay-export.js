// Export a completed paper replay entirely in the browser.
(() => {
  const columns = ['Type', 'Date', 'Symbol', 'Side', 'Strike', 'Expiry', 'Taken IST', 'Exited IST',
    'Lots', 'Units', 'Entry INR', 'Exit INR', 'Last Mark INR', 'Status', 'Exit Reason',
    'Realised P&L INR', 'Unrealised P&L INR', 'Metric', 'Value INR'];
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  const clock = value => Number.isFinite(value) ? time.format(value) : '';
  const round = value => Math.round(value * 100) / 100;
  function csvCell(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
    let text = String(value);
    if (/^\s*[=+@-]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  function replayCsv(day, trades, summary) {
    const rows = [columns];
    for (const r of trades) {
      if (!Number.isFinite(r.filled)) continue;
      const units = r.quantity ?? r.lot;
      const realised = r.state === 'CLOSED' && Number.isFinite(r.net) ? r.net : '';
      const unrealised = r.state !== 'CLOSED' && Number.isFinite(r.mark) &&
        Number.isFinite(r.entry) && Number.isFinite(units) ? round((r.mark - r.entry) * units) : '';
      rows.push(['Trade', day, r.symbol, r.side, r.strike, r.expiry, clock(r.filled), clock(r.exited),
        units / r.lot, units, r.entry, r.exit, r.mark, r.state, r.reason, realised, unrealised, '', '']);
    }
    for (const [metric, value] of [['Starting capital', summary.capital], ['Realised P&L', summary.booked],
      ['Unrealised P&L', summary.floating], ['Total estimated P&L', summary.total],
      ['Available cash', summary.available], ['Gross estimates exclude fees, taxes and slippage', '']]) {
      rows.push(['Summary', day, ...Array(15).fill(''), metric, value]);
    }
    return rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  }
  globalThis.RadarReplayExport = { replayCsv };
  if (typeof module !== 'undefined') module.exports = globalThis.RadarReplayExport;
})();
