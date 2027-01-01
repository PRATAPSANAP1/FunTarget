/** More than any message takes to arrive: a difference this large means the device's clock was changed. */
const CHANGED_MS = 5_000;
const REMEMBERED = 10;

/**
 * How far the server's clock is ahead of this device's, in ms. A message that arrives late makes the server seem behind,
 * never ahead, so the largest of the last few differences is the truest. One late message must not make the countdown jump.
 */
export class ServerClock {
  private heard: number[] = [];

  hear(serverTime: number, now: number): number {
    const ahead = serverTime - now;
    if (Math.abs(ahead - (this.heard[0] ?? ahead)) > CHANGED_MS) this.heard = [];
    this.heard = [ahead, ...this.heard].slice(0, REMEMBERED);
    return Math.max(...this.heard);
  }
}
