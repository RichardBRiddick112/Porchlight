// What the Android app (the `android` folder) does for its pages, because a page inside an app can't do it by itself. In a browser there's no `phone`.
export const phone = globalThis.PorchlightApp ?? null;

/** Lets the person keep a file: the browser downloads it, the app asks where to put it. */
export function saveFile(name, type, text) {
  const blob = new Blob([text], { type });
  if (phone) {
    const reader = new FileReader();
    reader.onload = () => phone.save(name, type, String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(blob);
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** The notifications of the app itself. Null in a browser, and in an app from before it had them. `on` resolves to what went wrong, or ''. */
export const notify = phone?.notifyOn ? {
  id: () => phone.notifyId(),
  on: () => new Promise((resolve) => { globalThis.porchlightNotified = (problem) => resolve({ problem }); phone.notifyOn(); }),
  off: () => phone.notifyOff(),
} : null;

/** The strips behind the clock and the phone's own buttons take the color of the page. */
let color = '';
export function matchPhone() {
  if (!phone) return;
  const now = getComputedStyle(document.querySelector('.shell') ?? document.documentElement).getPropertyValue('--bg').trim();
  if (now && now !== color) { color = now; phone.color(now); }
}

/** The phone's own voice, with the same names as a browser's. A page inside an app doesn't have one. */
function phoneVoice() {
  let saying = null;
  let count = 0;
  // The app calls this with 'start', 'end' or 'error'.
  globalThis.porchlightSaid = (id, what) => {
    if (saying?.id !== id) return;
    const { words } = saying;
    if (what !== 'start') saying = null;
    words[`on${what}`]?.({ error: 'synthesis-failed' });
  };
  return {
    speak(words) { if (!words.text) return; count += 1; saying = { id: count, words }; phone.say(count, words.text); },
    cancel() { saying = null; phone.hush(); },
  };
}
export const speech = phone ? phoneVoice() : globalThis.speechSynthesis;
export const Words = phone ? class { constructor(text) { this.text = text; } } : globalThis.SpeechSynthesisUtterance;
