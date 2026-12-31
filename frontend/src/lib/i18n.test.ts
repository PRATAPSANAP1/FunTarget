import { describe, expect, it } from 'vitest';
import { translate, WORDS } from './i18n';

describe('languages', () => {
  it('has every text in every language, with the same numbers in it', () => {
    const slots = (s: string) => (s.match(/\{\d\}/g) ?? []).sort().join();
    for (const [english, words] of Object.entries(WORDS)) for (const to of ['mr', 'hi', 'gu'] as const) expect(slots(words[to]), `${english} ${to}`).toBe(slots(english));
  });
  it('keeps numbers and accounts', () => {
    expect(translate('The limit is 5,000 coins on one number.', 'hi')).toBe('एक नंबर की सीमा 5,000 कॉइन्स है.');
    expect(translate('100 points sent to GK00230615', 'mr')).toBe('GK00230615 ला 100 पॉइंट्स पाठवले');
  });
  it('translates a result chosen by an administrator', () => {
    expect(translate('Number 7. Chosen by admin.', 'gu')).toBe('નંબર 7. એડમિને પસંદ કર્યું.');
    expect(translate('Congratulations!!! You Win. Chosen by admin.', 'hi')).toBe('बधाई हो!!! आप जीत गए. एडमिन ने चुना.');
  });
  it('leaves English and unknown texts alone', () => {
    expect(translate('Betting closed', 'en')).toBe('Betting closed');
    expect(translate('Something 12 else', 'mr')).toBe('Something 12 else');
  });
});
