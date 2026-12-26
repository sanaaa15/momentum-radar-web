export function inWindow(ms) {
  const minutes =
    new Date(ms).getUTCHours() * 60 + new Date(ms).getUTCMinutes();
  return minutes >= 210 && minutes < 600;
}
export class Supervisor {
  async tick(now, start) {
    if (this.pending) return this.pending;
    if (!inWindow(now)) {
      this.stop();
      return "outside";
    }
    const readyAt = Math.max(
      this.started || 0,
      (this.scanner?.engine?.session?.start ?? 0) - 300000,
    );
    if (
      this.scanner?.active &&
      (this.scanner.socket?.readyState === 1 || now - readyAt < 90000)
    ) {
      await this.scanner.tick();
      return this.scanner.socket?.readyState === 1 ? "connected" : "warming";
    }
    this.stop();
    this.pending = Promise.resolve()
      .then(start)
      .then((scanner) => {
        this.scanner = scanner;
        this.started = now;
        return "warming";
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }
  stop() {
    this.scanner?.stop();
    this.scanner = null;
  }
}
