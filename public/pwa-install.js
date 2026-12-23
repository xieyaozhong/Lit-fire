'use strict';

(() => {
  const isStandalone = () =>
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;

  if (isStandalone()) {
    document.documentElement.classList.add('is-pwa');
    return;
  }

  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isSafari = /^((?!crios|fxios|edgios|opios).)*safari/i.test(navigator.userAgent);
  const dismissedAt = Number(localStorage.getItem('litFireInstallDismissedAt') || 0);
  const canShowIosGuide = Date.now() - dismissedAt > 1000 * 60 * 60 * 24 * 7;
  let deferredPrompt = null;


  function removeCard() {
    document.querySelector('.pwa-install-card')?.remove();
  }

  function showCard({ title, message, actionLabel, onAction }) {
    removeCard();
    const card = document.createElement('aside');
    card.className = 'pwa-install-card';
    card.setAttribute('role', 'complementary');
    card.setAttribute('aria-label', title);

    const copy = document.createElement('div');
    const strong = document.createElement('strong');
    const paragraph = document.createElement('p');
    strong.textContent = title;
    paragraph.textContent = message;
    copy.append(strong, paragraph);

    const actions = document.createElement('div');
    actions.className = 'pwa-install-actions';

    if (actionLabel && onAction) {
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'primary-button pwa-install-primary';
      action.textContent = actionLabel;
      action.addEventListener('click', onAction);
      actions.appendChild(action);
    }

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'secondary-button pwa-install-close';
    close.textContent = '稍後';
    close.addEventListener('click', () => {
      localStorage.setItem('litFireInstallDismissedAt', String(Date.now()));
      removeCard();
    });
    actions.appendChild(close);

    card.append(copy, actions);
    (document.querySelector('.app-shell') || document.body).appendChild(card);
  }

  // 讓其他模組（例如「更換 App 圖示」）也能觸發安裝。
  window.firePassInstall = {
    available: () => Boolean(deferredPrompt),
    async prompt() {
      if (!deferredPrompt) return false;
      const promptEvent = deferredPrompt;
      deferredPrompt = null;
      removeCard();
      promptEvent.prompt();
      const choice = await promptEvent.userChoice.catch(() => null);
      return choice?.outcome === 'accepted';
    }
  };

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    window.dispatchEvent(new CustomEvent('firepass:installable'));
    showCard({
      title: '把傳火計畫安裝到主畫面',
      message: '安裝後會像 App 一樣全螢幕開啟。小提示：先點出火焰再安裝，主畫面圖示就會是你的火。',
      actionLabel: '立即安裝',
      onAction: () => window.firePassInstall.prompt()
    });
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    removeCard();
  });

  window.addEventListener('load', () => {
    if (isIos && isSafari && canShowIosGuide) {
      window.setTimeout(() => {
        showCard({
          title: '安裝到 iPhone 主畫面',
          message: '點 Safari 的分享按鈕，再選「加入主畫面」。先點出火焰再加入，圖示就會是你的火。',
          actionLabel: '',
          onAction: null
        });
      }, 1400);
    }
  });
})();
