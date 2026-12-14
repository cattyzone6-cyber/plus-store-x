import { useEffect, useRef } from 'react';

export interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
}

declare global {
  interface Window {
    onTelegramAuth?: (user: TelegramUser) => void;
  }
}

/**
 * The official Telegram Login Widget (https://core.telegram.org/widgets/login). The bot must have
 * this site's domain set in @BotFather (/setdomain). request-access=write lets the bot message the
 * customer about their orders even if they never opened the bot.
 */
export function TelegramLogin({ bot, lang, onAuth }: { bot: string; lang: string; onAuth: (u: TelegramUser) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const cb = useRef(onAuth);
  cb.current = onAuth;

  useEffect(() => {
    window.onTelegramAuth = (u) => cb.current(u);
    const el = box.current;
    if (!el) return;
    el.innerHTML = '';
    const s = document.createElement('script');
    s.src = 'https://telegram.org/js/telegram-widget.js?22';
    s.async = true;
    s.setAttribute('data-telegram-login', bot);
    s.setAttribute('data-size', 'large');
    s.setAttribute('data-radius', '14');
    s.setAttribute('data-userpic', 'false');
    s.setAttribute('data-request-access', 'write');
    s.setAttribute('data-lang', lang);
    s.setAttribute('data-onauth', 'onTelegramAuth(user)');
    el.appendChild(s);
    return () => {
      el.innerHTML = '';
      delete window.onTelegramAuth;
    };
  }, [bot, lang]);

  return <div ref={box} className="flex min-h-[48px] justify-center" />;
}
