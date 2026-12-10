import { getSettings } from './settings.ts';

let lastText = '';
let lastAt = 0;

export function speak(text: string, force = false) {
  if (!force && !getSettings().voice) return;
  if (!('speechSynthesis' in window)) return;
  // Avoid double-speaking the same prompt (e.g. from React re-renders).
  if (text === lastText && Date.now() - lastAt < 4000) return;
  lastText = text;
  lastAt = Date.now();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = navigator.language || 'en-US';
  u.rate = 1.02;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

export function stopSpeaking() {
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}
