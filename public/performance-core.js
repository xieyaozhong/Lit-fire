'use strict';

(() => {
  const nativeRequestAnimationFrame = window.requestAnimationFrame.bind(window);
  const nativeCancelAnimationFrame = window.cancelAnimationFrame.bind(window);
  // 其他動畫限制在每秒 30 格（省電），火焰本身用原生的更新率，才會順
  window.firePassFrames = { request: nativeRequestAnimationFrame, cancel: nativeCancelAnimationFrame };

  // 手上是什麼裝置。iPad 會說自己是 Mac，要看能不能觸控；平板看螢幕的短邊，和安卓分辨平板的方法一樣
  const apple = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const tablet = navigator.maxTouchPoints > 0 && Math.min(window.screen.width, window.screen.height) >= 600;
  window.firePassDevice = {
    apple,
    tablet,
    /** 天空在螢幕的哪一邊（x 往右、y 往上，m/s²）。感測器的座標跟著機身，橫拿時不會跟著畫面轉；iPhone 和 iPad 的正負號又和別人相反。 */
    sky(g) {
      const turn = ((window.screen.orientation?.angle ?? window.orientation ?? 0) * Math.PI) / 180;
      const [x, y] = [g.x, g.y].map((v) => (Number(v) || 0) * (apple ? -1 : 1));
      return { x: x * Math.cos(turn) - y * Math.sin(turn), y: x * Math.sin(turn) + y * Math.cos(turn) };
    }
  };

  const nativeSetInterval = window.setInterval.bind(window);
  const nativeFetch = window.fetch.bind(window);
  const nativeGetContext = HTMLCanvasElement.prototype.getContext;

  const FRAME_INTERVAL = 1000 / 30;
  const lastFrameByCallback = new WeakMap();
  const timeoutByFrameId = new Map();
  let nextFrameId = 1;

  function scheduleFrame(callback) {
    const id = nextFrameId++;

    const tick = (timestamp) => {
      if (!timeoutByFrameId.has(id)) return;

      if (document.hidden) {
        const timeout = window.setTimeout(() => {
          timeoutByFrameId.set(id, nativeRequestAnimationFrame(tick));
        }, 220);
        timeoutByFrameId.set(id, timeout);
        return;
      }

      const lastFrame = lastFrameByCallback.get(callback) || 0;
      if (timestamp - lastFrame >= FRAME_INTERVAL - 1) {
        timeoutByFrameId.delete(id);
        lastFrameByCallback.set(callback, timestamp);
        callback(timestamp);
        return;
      }

      timeoutByFrameId.set(id, nativeRequestAnimationFrame(tick));
    };

    timeoutByFrameId.set(id, nativeRequestAnimationFrame(tick));
    return id;
  }

  window.requestAnimationFrame = scheduleFrame;
  window.cancelAnimationFrame = (id) => {
    const nativeId = timeoutByFrameId.get(id);
    timeoutByFrameId.delete(id);
    if (nativeId !== undefined) {
      nativeCancelAnimationFrame(nativeId);
      window.clearTimeout(nativeId);
    }
  };

  window.setInterval = (callback, delay = 0, ...args) => {
    const optimizedDelay = delay > 0 && delay < 1300 ? 1300 : delay;
    return nativeSetInterval(callback, optimizedDelay, ...args);
  };

  function createNoopGradient() {
    return { addColorStop() {} };
  }

  function createNoopContext(canvas) {
    const values = { canvas };
    const noop = () => {};
    return new Proxy(values, {
      get(target, property) {
        if (property in target) return target[property];
        if (property === 'createRadialGradient' || property === 'createLinearGradient' || property === 'createConicGradient') {
          return createNoopGradient;
        }
        if (property === 'measureText') return () => ({ width: 0 });
        return noop;
      },
      set(target, property, value) {
        target[property] = value;
        return true;
      }
    });
  }

  const disabledContexts = new WeakMap();
  HTMLCanvasElement.prototype.getContext = function optimizedGetContext(type, options) {
    if (this.id === 'flameCanvas' && type === '2d') {
      if (!disabledContexts.has(this)) disabledContexts.set(this, createNoopContext(this));
      this.dataset.rendererDisabled = 'true';
      return disabledContexts.get(this);
    }
    return nativeGetContext.call(this, type, options);
  };

  window.fetch = async (...args) => {
    const response = await nativeFetch(...args);
    const nativeClone = response.clone.bind(response);
    const sharedSource = nativeClone();
    let sharedJsonPromise = null;

    response.clone = () => {
      const clone = nativeClone();
      clone.json = () => {
        if (!sharedJsonPromise) sharedJsonPromise = sharedSource.json();
        return sharedJsonPromise;
      };
      return clone;
    };

    return response;
  };

  const style = document.createElement('style');
  style.textContent = `
    #flameCanvas[data-renderer-disabled="true"] {
      display: none !important;
    }

    html.fire-page-hidden *,
    html.fire-page-hidden *::before,
    html.fire-page-hidden *::after {
      animation-play-state: paused !important;
    }

    @media (prefers-reduced-motion: reduce) {
      #ambientCanvas {
        opacity: 0.42;
      }
    }
  `;
  document.head.appendChild(style);

  function syncVisibility() {
    document.documentElement.classList.toggle('fire-page-hidden', document.hidden);
  }

  document.addEventListener('visibilitychange', syncVisibility, { passive: true });
  syncVisibility();
})();
