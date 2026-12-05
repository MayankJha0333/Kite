document.title = 'offscreen alive'; chrome.runtime.sendMessage({ offscreenReady: true }).catch(() => {});
