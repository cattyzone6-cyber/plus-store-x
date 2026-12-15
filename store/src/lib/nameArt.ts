// A product without a picture gets one made from its name (components/ui.tsx Cover):
// the brand word on a dark tile tinted with one colour of its own.

/** Words that are not the brand ("ChatGPT Plus" → ChatGPT; "اشتراك نتفليكس" → نتفليكس). */
const FILLER = new Set([
  'اشتراك', 'اشتراكات', 'باقة', 'باقات', 'بطاقة', 'بطاقات', 'حساب', 'حسابات', 'شحن', 'رصيد', 'كود', 'تفعيل',
  'subscription', 'account', 'card', 'gift', 'code', 'topup', 'top-up', 'the',
]);

/** Brand colours of well-known services, as a hue (one soft colour, never the full logo). */
const KNOWN: [RegExp, number][] = [
  [/chat\s*gpt|openai|شات\s*جي/i, 162], [/claude|anthropic|كلود/i, 22], [/gemini|جيميني|جمناي/i, 222],
  [/google|جوجل|قوقل/i, 214], [/netflix|نتفليكس|نتفلكس/i, 357], [/youtube|يوتيوب/i, 0], [/spotify|سبوتيفاي/i, 141],
  [/shahid|شاهد/i, 152], [/disney|ديزني/i, 228], [/canva|كانفا/i, 192], [/capcut|كاب\s*كت/i, 200],
  [/adobe|photoshop|أدوبي|ادوبي/i, 4], [/microsoft|office|copilot|مايكروسوفت/i, 206], [/apple|icloud|ابل|آبل/i, 220],
  [/telegram|تيليجرام|تلغرام/i, 200], [/discord|ديسكورد/i, 235], [/playstation|psn|بلايستيشن/i, 222],
  [/xbox|اكس\s*بوكس/i, 120], [/steam|ستيم/i, 210], [/pubg|ببجي/i, 38], [/free\s*fire|فري\s*فاير/i, 28],
  [/vpn|في\s*بي\s*ان/i, 190], [/perplexity|بيربليكسيتي/i, 180], [/midjourney/i, 265], [/grok|x\.ai/i, 0],
  [/amazon|prime|أمازون|امازون/i, 33], [/tiktok|تيك\s*توك/i, 330], [/snapchat|سناب/i, 52], [/linkedin/i, 205],
];

export interface NameArt {
  /** the big word ("ChatGPT") */
  word: string;
  /** the smaller line under it on larger tiles ("Plus"), may be empty */
  rest: string;
  /** one letter for tiny tiles */
  initial: string;
  hue: number;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
}

export function nameArt(name: string): NameArt {
  const clean = name.replace(/[([{].*?[)\]}]/g, ' ').replace(/[|•·–—:،,]+/g, ' ').replace(/\s+/g, ' ').trim() || name.trim();
  const words = clean.split(' ').filter(Boolean);
  let i = 0;
  while (i < words.length - 1 && FILLER.has(words[i].toLowerCase())) i++;
  let word = words[i] ?? clean;
  let next = i + 1;
  // short brand words read better with the next word ("TOD TV", "HBO Max")
  if (word.length <= 3 && words[next] && words[next].length <= 6) word = `${word} ${words[next++]}`;
  const rest = words.slice(next).join(' ').slice(0, 22);
  const known = KNOWN.find(([re]) => re.test(clean));
  const hue = known ? known[1] : hash(word.toLowerCase()) % 360;
  // Arabic "ال" (the) is not the word: "التعليم" → ت, not an alif that reads like "I"
  const letters = Array.from(/^ال\p{L}{2}/u.test(word) ? word.slice(2) : word);
  return { word, rest, initial: letters[0]?.toUpperCase() ?? '•', hue };
}
