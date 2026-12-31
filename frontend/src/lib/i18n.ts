import { create } from 'zustand';

export const LANGUAGES = { mr: 'Marathi', hi: 'Hindi', en: 'English', gu: 'Gujarati' } as const;
export type Language = keyof typeof LANGUAGES;
type Words = Record<Exclude<Language, 'en'>, string>;

/** By the English text, with {0}, {1} for the numbers and accounts in it. A text that is not here stays in English. */
export const WORDS: Record<string, Words> = {
  // The table's message bar
  'Waiting for players': { mr: 'खेळाडूंची वाट पाहत आहे', hi: 'खिलाड़ियों का इंतज़ार है', gu: 'ખેલાડીઓની રાહ જોવાય છે' },
  'Waiting for {0} players': { mr: '{0} खेळाडूंची वाट पाहत आहे', hi: '{0} खिलाड़ियों का इंतज़ार है', gu: '{0} ખેલાડીઓની રાહ જોવાય છે' },
  'Please Bet to Start Game. Minimum Bet={0}': { mr: 'खेळ सुरू करण्यासाठी बेट लावा. किमान बेट={0}', hi: 'खेल शुरू करने के लिए बेट लगाएं. न्यूनतम बेट={0}', gu: 'રમત શરૂ કરવા બેટ લગાવો. ન્યૂનતમ બેટ={0}' },
  'Betting closed': { mr: 'बेटिंग बंद झाली', hi: 'बेटिंग बंद हो गई', gu: 'બેટિંગ બંધ થઈ' },
  'For amusement only no cash value.': { mr: 'फक्त मनोरंजनासाठी. रोख मूल्य नाही.', hi: 'केवल मनोरंजन के लिए. कोई नकद मूल्य नहीं.', gu: 'ફક્ત મનોરંજન માટે. કોઈ રોકડ મૂલ્ય નથી.' },
  Result: { mr: 'निकाल', hi: 'परिणाम', gu: 'પરિણામ' },
  'Next round starting': { mr: 'पुढचा राउंड सुरू होत आहे', hi: 'अगला राउंड शुरू हो रहा है', gu: 'આગળનો રાઉન્ડ શરૂ થાય છે' },
  'Your Bet Has Been Accepted.': { mr: 'तुमची बेट स्वीकारली आहे.', hi: 'आपकी बेट स्वीकार कर ली गई है.', gu: 'તમારી બેટ સ્વીકારાઈ ગઈ છે.' },
  'You can either make Bet or Press BETOK Button': { mr: 'बेट लावा किंवा BETOK बटण दाबा', hi: 'बेट लगाएं या BETOK बटन दबाएं', gu: 'બેટ લગાવો અથવા BETOK બટન દબાવો' },
  'Game Over. Press PrevBetOK Button or Make Bet': { mr: 'गेम ओव्हर. PrevBetOK बटण दाबा किंवा बेट लावा', hi: 'गेम ओवर. PrevBetOK बटन दबाएं या बेट लगाएं', gu: 'ગેમ ઓવર. PrevBetOK બટન દબાવો અથવા બેટ લગાવો' },
  'Your previous bet will be placed when betting opens.': { mr: 'बेटिंग सुरू झाल्यावर तुमची मागील बेट लावली जाईल.', hi: 'बेटिंग शुरू होने पर आपकी पिछली बेट लगाई जाएगी.', gu: 'બેટિંગ શરૂ થતાં તમારી અગાઉની બેટ લગાવાશે.' },
  'Congratulations!!! You Win.': { mr: 'अभिनंदन!!! तुम्ही जिंकलात.', hi: 'बधाई हो!!! आप जीत गए.', gu: 'અભિનંદન!!! તમે જીત્યા.' },
  'Please press Take to collect your win first.': { mr: 'आधी तुमची जिंकलेली रक्कम घेण्यासाठी Take दाबा.', hi: 'पहले अपनी जीत लेने के लिए Take दबाएं.', gu: 'પહેલા તમારી જીત લેવા માટે Take દબાવો.' },
  'Chosen by admin.': { mr: 'अ‍ॅडमिनने निवडले.', hi: 'एडमिन ने चुना.', gu: 'એડમિને પસંદ કર્યું.' },
  'Number {0}': { mr: 'नंबर {0}', hi: 'नंबर {0}', gu: 'નંબર {0}' },
  'Tap a number to cancel it': { mr: 'रद्द करण्यासाठी नंबर दाबा', hi: 'रद्द करने के लिए नंबर दबाएं', gu: 'રદ કરવા નંબર દબાવો' },
  'Tap a number to bet on it.': { mr: 'बेट लावण्यासाठी नंबर दाबा.', hi: 'बेट लगाने के लिए नंबर दबाएं.', gu: 'બેટ લગાવવા નંબર દબાવો.' },
  Reconnecting: { mr: 'पुन्हा जोडत आहे', hi: 'फिर से जुड़ रहा है', gu: 'ફરી જોડાઈ રહ્યું છે' },
  'Room paused': { mr: 'रूम थांबवली आहे', hi: 'रूम रुका हुआ है', gu: 'રૂમ થોભાવેલ છે' },
  'Cannot reach the server. Retrying': { mr: 'सर्व्हरशी संपर्क होत नाही. पुन्हा प्रयत्न सुरू', hi: 'सर्वर से संपर्क नहीं हो रहा. फिर कोशिश जारी', gu: 'સર્વરનો સંપર્ક થતો નથી. ફરી પ્રયાસ ચાલુ' },
  'Betting closed. Late chips were returned.': { mr: 'बेटिंग बंद झाली. उशिरा लावलेल्या चिप्स परत केल्या.', hi: 'बेटिंग बंद हो गई. देर से लगाए चिप्स लौटा दिए गए.', gu: 'બેટિંગ બંધ થઈ. મોડા મૂકેલા ચિપ્સ પાછા આપ્યા.' },
  'You do not have enough coins.': { mr: 'तुमच्याकडे पुरेसे कॉइन्स नाहीत.', hi: 'आपके पास पर्याप्त कॉइन्स नहीं हैं.', gu: 'તમારી પાસે પૂરતા કોઇન્સ નથી.' },
  'The limit is {0} coins per round.': { mr: 'एका राउंडची मर्यादा {0} कॉइन्स आहे.', hi: 'एक राउंड की सीमा {0} कॉइन्स है.', gu: 'એક રાઉન્ડની મર્યાદા {0} કોઇન્સ છે.' },
  'The limit is {0} coins on one number.': { mr: 'एका नंबरची मर्यादा {0} कॉइन्स आहे.', hi: 'एक नंबर की सीमा {0} कॉइन्स है.', gu: 'એક નંબરની મર્યાદા {0} કોઇન્સ છે.' },
  'You have no previous bet to repeat.': { mr: 'पुन्हा लावण्यासाठी मागील बेट नाही.', hi: 'दोहराने के लिए कोई पिछली बेट नहीं है.', gu: 'ફરી લગાવવા માટે અગાઉની બેટ નથી.' },
  '{0} coins returned.': { mr: '{0} कॉइन्स परत केले.', hi: '{0} कॉइन्स लौटा दिए गए.', gu: '{0} કોઇન્સ પાછા આપ્યા.' },
  '{0} coins were added to your wallet.': { mr: 'तुमच्या खात्यात {0} कॉइन्स जमा झाले.', hi: 'आपके खाते में {0} कॉइन्स जमा हुए.', gu: 'તમારા ખાતામાં {0} કોઇન્સ જમા થયા.' },
  'Betting is closed for this round.': { mr: 'या राउंडची बेटिंग बंद झाली आहे.', hi: 'इस राउंड की बेटिंग बंद हो गई है.', gu: 'આ રાઉન્ડની બેટિંગ બંધ થઈ ગઈ છે.' },
  'You are offline. Reconnecting.': { mr: 'तुम्ही ऑफलाइन आहात. पुन्हा जोडत आहे.', hi: 'आप ऑफ़लाइन हैं. फिर से जुड़ रहा है.', gu: 'તમે ઓફલાઇન છો. ફરી જોડાઈ રહ્યું છે.' },
  // Login and the page after it
  'Please Now Login': { mr: 'कृपया आता लॉगिन करा', hi: 'कृपया अब लॉगिन करें', gu: 'કૃપા કરીને હવે લોગિન કરો' },
  'Logged out successfully!': { mr: 'यशस्वीरित्या लॉगआउट झाले!', hi: 'सफलतापूर्वक लॉगआउट हुआ!', gu: 'સફળતાપૂર્વક લોગઆઉટ થયું!' },
  'Please Wait...': { mr: 'कृपया थांबा...', hi: 'कृपया प्रतीक्षा करें...', gu: 'કૃપા કરીને રાહ જુઓ...' },
  'Account or password is incorrect.': { mr: 'अकाउंट किंवा पासवर्ड चुकीचा आहे.', hi: 'अकाउंट या पासवर्ड गलत है.', gu: 'એકાઉન્ટ અથવા પાસવર્ડ ખોટો છે.' },
  'This account is suspended.': { mr: 'हे अकाउंट निलंबित आहे.', hi: 'यह अकाउंट निलंबित है.', gu: 'આ એકાઉન્ટ સસ્પેન્ડ છે.' },
  'We cannot reach the server. Check your connection and try again.': { mr: 'सर्व्हरशी संपर्क होत नाही. कनेक्शन तपासून पुन्हा प्रयत्न करा.', hi: 'सर्वर से संपर्क नहीं हो रहा. कनेक्शन जांचकर फिर कोशिश करें.', gu: 'સર્વરનો સંપર્ક થતો નથી. કનેક્શન તપાસી ફરી પ્રયાસ કરો.' },
  'Too many requests. Please wait and try again.': { mr: 'खूप प्रयत्न झाले. थोडे थांबून पुन्हा प्रयत्न करा.', hi: 'बहुत ज़्यादा कोशिशें हुईं. थोड़ा रुककर फिर कोशिश करें.', gu: 'ઘણા પ્રયાસ થયા. થોડી રાહ જોઈ ફરી પ્રયાસ કરો.' },
  'Check Authenticity': { mr: 'सत्यता तपासा', hi: 'प्रामाणिकता जांचें', gu: 'પ્રમાણિકતા તપાસો' },
  Settings: { mr: 'सेटिंग्ज', hi: 'सेटिंग्स', gu: 'સેટિંગ્સ' },
  'Language:': { mr: 'भाषा:', hi: 'भाषा:', gu: 'ભાષા:' },
  Ok: { mr: 'ठीक आहे', hi: 'ठीक है', gu: 'બરાબર' },
  'No table is free right now': { mr: 'सध्या एकही टेबल रिकामे नाही', hi: 'अभी कोई टेबल खाली नहीं है', gu: 'હમણાં કોઈ ટેબલ ખાલી નથી' },
  // Point transfers
  'Points received': { mr: 'पॉइंट्स मिळाले', hi: 'पॉइंट्स मिल गए', gu: 'પોઇન્ટ્સ મળ્યા' },
  'Points sent back': { mr: 'पॉइंट्स परत पाठवले', hi: 'पॉइंट्स वापस भेज दिए', gu: 'પોઇન્ટ્સ પાછા મોકલ્યા' },
  'Transfer cancelled': { mr: 'ट्रान्सफर रद्द केले', hi: 'ट्रांसफर रद्द किया गया', gu: 'ટ્રાન્સફર રદ કર્યું' },
  'No points to receive': { mr: 'घेण्यासाठी पॉइंट्स नाहीत', hi: 'लेने के लिए पॉइंट्स नहीं हैं', gu: 'લેવા માટે પોઇન્ટ્સ નથી' },
  'No points to reject': { mr: 'नाकारण्यासाठी पॉइंट्स नाहीत', hi: 'अस्वीकार करने के लिए पॉइंट्स नहीं हैं', gu: 'નકારવા માટે પોઇન્ટ્સ નથી' },
  'Select a transfer first': { mr: 'आधी ट्रान्सफर निवडा', hi: 'पहले ट्रांसफर चुनें', gu: 'પહેલા ટ્રાન્સફર પસંદ કરો' },
  'The other player was faster': { mr: 'दुसऱ्या खेळाडूने आधीच केले', hi: 'दूसरे खिलाड़ी ने पहले कर दिया', gu: 'બીજા ખેલાડીએ પહેલા કરી દીધું' },
  '{0} points sent to {1}': { mr: '{1} ला {0} पॉइंट्स पाठवले', hi: '{1} को {0} पॉइंट्स भेजे गए', gu: '{1} ને {0} પોઇન્ટ્સ મોકલ્યા' },
  'You have no PIN yet. Ask the administrator for one.': { mr: 'तुमच्याकडे अजून PIN नाही. अ‍ॅडमिनकडे मागा.', hi: 'आपके पास अभी PIN नहीं है. एडमिन से मांगें.', gu: 'તમારી પાસે હજુ PIN નથી. એડમિન પાસે માંગો.' },
  'Too many wrong PINs. Try again in {0} minutes.': { mr: 'खूप वेळा चुकीचा PIN. {0} मिनिटांनी पुन्हा प्रयत्न करा.', hi: 'कई बार गलत PIN. {0} मिनट बाद फिर कोशिश करें.', gu: 'ઘણી વાર ખોટો PIN. {0} મિનિટ પછી ફરી પ્રયાસ કરો.' },
  'The PIN is not right.': { mr: 'PIN चुकीचा आहे.', hi: 'PIN गलत है.', gu: 'PIN ખોટો છે.' },
  'There is no such account.': { mr: 'असे अकाउंट नाही.', hi: 'ऐसा कोई अकाउंट नहीं है.', gu: 'આવું કોઈ એકાઉન્ટ નથી.' },
  'You cannot send points to yourself.': { mr: 'स्वतःला पॉइंट्स पाठवता येत नाहीत.', hi: 'आप खुद को पॉइंट्स नहीं भेज सकते.', gu: 'તમે પોતાને પોઇન્ટ્સ મોકલી શકતા નથી.' },
};

const BY_ADMIN = 'Chosen by admin.';

export function translate(text: string, to: Language): string {
  if (to === 'en') return text;
  // "Number 7. Chosen by admin." is two texts.
  if (text !== BY_ADMIN && text.endsWith(BY_ADMIN)) {
    const first = text.slice(0, -BY_ADMIN.length).trim();
    const known = translate(first, to);
    return `${known === first ? `${translate(first.replace(/\.$/, ''), to)}.` : known} ${translate(BY_ADMIN, to)}`;
  }
  const values: string[] = [];
  const key = text.replace(/\b(?:GK)?\d[\d,]*/g, (v) => `{${values.push(v) - 1}}`);
  return WORDS[key]?.[to].replace(/\{(\d)\}/g, (_, i) => values[+i]!) ?? text;
}

const KEY = 'ft_language';
const saved = () => {
  try {
    const v = localStorage.getItem(KEY);
    return v && v in LANGUAGES ? (v as Language) : 'en';
  } catch {
    return 'en';
  }
};
export const useLanguage = create<{ language: Language; choose: (language: Language) => void }>((set) => ({
  language: typeof localStorage === 'undefined' ? 'en' : saved(),
  choose: (language) => {
    set({ language });
    try {
      localStorage.setItem(KEY, language);
    } catch {
      /* storage is blocked: kept until the page is left */
    }
  },
}));

/** Translates texts into the player's language. */
export function useT() {
  const language = useLanguage((s) => s.language);
  return (text: string) => translate(text, language);
}
