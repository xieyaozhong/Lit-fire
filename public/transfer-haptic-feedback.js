'use strict';

// 傳火成功時的觸感：Android 用震動；iPhone 不開放網頁震動，用系統開關的輕觸回饋代替（盡力而為）。
// 畫面上的儀式由 fire-rite.js 負責，聲音由 flame-sound.js 負責。
(() => {
  if (window.__transferHapticFeedbackLoaded) return;
  window.__transferHapticFeedbackLoaded = true;

  // iPhone 的網頁不能震動，但切換系統開關時會有一下輕觸回饋；用看不見的開關借來用
  const canVibrate = typeof navigator.vibrate === 'function';
  const knob = document.createElement('label');
  knob.setAttribute('aria-hidden', 'true');
  knob.style.display = 'none';
  knob.innerHTML = '<input type="checkbox" switch tabindex="-1">';
  document.body.appendChild(knob);
  function tick() {
    try {
      knob.click();
    } catch {
      // 沒有觸覺回饋也不影響傳火
    }
  }

  let timers = [];
  function softTaps(delays) {
    timers.forEach((timer) => window.clearTimeout(timer));
    timers = delays.map((delay) => window.setTimeout(tick, delay));
  }

  /** 震動；不支援時改用輕觸回饋。 */
  function haptic(pattern, taps) {
    if (canVibrate) {
      navigator.vibrate(0);
      if (navigator.vibrate(pattern) !== false) return;
    }
    softTaps(taps);
  }

  window.addEventListener('firepass:transfer', (event) => {
    if (event.detail?.direction === 'sent') haptic([105, 45, 165], [0, 145, 310]);
    else haptic([70, 35, 105, 45, 190], [0, 90, 205, 345]);
  });

  // 敲擊火環：Android 的震動由節奏引擎負責，iPhone 在手指離開時輕觸一下
  if (!canVibrate) {
    document.getElementById('ignitionButton')?.addEventListener('click', (event) => {
      if (!event.currentTarget.classList.contains('lit')) tick();
    });
  }

  window.firePassHaptic = haptic;
})();
