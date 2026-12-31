/** Spins in a row without a bet after which a player is logged out. */
export const IDLE_SPINS = 3;

/** Counts spins in a row that a player watched without betting. A bet starts the count again. */
export class IdleSpins {
  private count = 0;
  private watched = '';

  /** Betting closed while the player was at the table. Only such rounds count: someone who sits down during a spin had no chance to bet. */
  closed(roundId: string) {
    this.watched = roundId;
  }

  /** The round is over. True when the player should be logged out. */
  finished(roundId: string, bet: number): boolean {
    if (bet > 0) this.count = 0;
    else if (roundId === this.watched) this.count++;
    this.watched = '';
    return this.count >= IDLE_SPINS;
  }
}
