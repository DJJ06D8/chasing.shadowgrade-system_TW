const CACHE_NAME = 'nexus-grade-v5-5-1';
const APP_SHELL = [
  './',
  './index.html',
  './admin.html',
  './admin_4.html',
  './student.html',
  './parent.html',
  './chat.html',
  './manifest.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // 逐一安全快取，避免單一檔名不存在導致整個 Service Worker 安裝失敗
      await Promise.allSettled(
        APP_SHELL.map((url) =>
          fetch(url).then((res) => {
            if (res && res.ok) return cache.put(url, res);
          })
        )
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // 絕不快取 Supabase 資料庫與即時通聯請求，確保成績、訊息與通話狀態即時同步
  if (url.hostname.includes('supabase.co')) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && url.origin === self.location.origin) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});

// ================= 手機背景推播通知接收（支援成績公告＋語音來電與新訊息） =================
self.addEventListener('push', (event) => {
  let payload = {
    title: 'NEXUS GRADE 成績與班務通知',
    body: '您有一則新的成績發布、訊息或語音來電，點擊查看！',
    url: './index.html',
    isCall: false,
    tag: 'nexus-grade-notice'
  };

  if (event.data) {
    try {
      payload = { ...payload, ...event.data.json() };
    } catch (e) {
      payload.body = event.data.text();
    }
  }

  const isCall = Boolean(payload.isCall);
  const options = {
    body: payload.body,
    tag: payload.tag || (isCall ? 'nexus-incoming-call' : 'nexus-grade-notice'),
    renotify: true,
    requireInteraction: isCall,
    vibrate: isCall
      ? [500, 250, 500, 250, 500, 250, 500]
      : [200, 100, 200],
    data: {
      url: payload.url || './index.html',
      isCall,
      peerId: payload.peerId || null
    },
    actions: isCall
      ? [
          { action: 'answer', title: '📞 立即接聽' },
          { action: 'dismiss', title: '稍後查看' }
        ]
      : [{ action: 'open', title: '立即查看' }]
  };

  event.waitUntil(
    self.registration.showNotification(payload.title, options)
  );
});

// ================= 點擊通知橫幅或快捷按鈕後自動聚焦頁面並導向通話／對話 =================
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const notifData = event.notification.data || {};
  let rawUrl = notifData.url || './index.html';
  const isAutoAnswer = event.action === 'answer';

  if (isAutoAnswer && !rawUrl.includes('auto_answer=1')) {
    rawUrl += (rawUrl.includes('?') ? '&' : '?') + 'auto_answer=1';
  }

  const targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windowClients) => {
      // 1. 若目標是後台指揮終端，優先聚焦已開啟的 admin 視窗，避免重複開啟分頁
      if (targetUrl.includes('admin')) {
        for (const client of windowClients) {
          if (client.url.includes('admin') && 'focus' in client) {
            client.postMessage({
              type: 'NEXUS_NOTIFICATION_CLICK',
              isCall: Boolean(notifData.isCall),
              autoAnswer: isAutoAnswer,
              peerId: notifData.peerId || null
            });
            return client.focus();
          }
        }
      }

      // 2. 若目標是聊天室 chat.html，聚焦並導向指定通話／聯絡人
      if (targetUrl.includes('chat.html')) {
        for (const client of windowClients) {
          if (client.url.includes('chat.html') && 'focus' in client) {
            if ('navigate' in client && client.url !== targetUrl) {
              await client.navigate(targetUrl);
            }
            return client.focus();
          }
        }
      }

      // 3. 其他已開啟的同網址分頁直接聚焦
      for (const client of windowClients) {
        if (client.url === targetUrl && 'focus' in client) {
          return client.focus();
        }
      }

      // 4. 若尚未開啟任何視窗，則開啟新分頁
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});