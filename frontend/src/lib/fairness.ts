/** The same calculation the server uses, done here so nobody has to trust the server's word for it. */
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const LIMIT = Math.floor(2 ** 32 / 10) * 10;

export async function verifyRound(roundId: string, seed: string, commitment: string) {
  const digest = hex(await crypto.subtle.digest('SHA-256', enc.encode(`${seed}:${roundId}`)));
  const key = await crypto.subtle.importKey('raw', enc.encode(seed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  for (let n = 0; ; n++) {
    const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`${roundId}:${n}`));
    const value = new DataView(mac).getUint32(0);
    if (value < LIMIT) return { commitmentMatches: digest === commitment, number: value % 10 };
  }
}
