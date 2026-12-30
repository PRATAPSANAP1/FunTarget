/** The same calculation the server uses, done here so nobody has to trust the server's word for it. */
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const LIMIT = Math.floor(2 ** 32 / 10) * 10;

export async function verifyRound(roundId: string, seed: string, commitment: string, bonusChance: number) {
  const digest = hex(await crypto.subtle.digest('SHA-256', enc.encode(`${seed}:${roundId}`)));
  const key = await crypto.subtle.importKey('raw', enc.encode(seed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const uint32 = async (text: string) => new DataView(await crypto.subtle.sign('HMAC', key, enc.encode(text))).getUint32(0);
  const percent = ((await uint32(`${roundId}:picture`)) / 2 ** 32) * 100;
  const picture = percent < bonusChance ? 3 : [1, 2, 4][Math.min(2, Math.floor(((percent - bonusChance) / (100 - bonusChance)) * 3))]!;
  for (let n = 0; ; n++) {
    const value = await uint32(`${roundId}:${n}`);
    if (value < LIMIT) return { commitmentMatches: digest === commitment, number: value % 10, picture };
  }
}
