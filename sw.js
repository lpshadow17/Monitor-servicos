// Service worker do NOC Mobile: recebe o push enviado pelo GitHub Actions
// (quando um serviço muda de status) e mostra a notificação no celular.
// Sem ele, o navegador não tem como exibir o push. Não faz mais nada:
// não lê status, não envia dados, só mostra a notificação e abre a página.
self.addEventListener('push', function (event) {
    var data = {};
    try { data = event.data ? event.data.json() : {}; } catch (e) { /* mantém o padrão */ }
    var title = data.title || 'Monitor de Serviços';
    var options = {
        body: data.body || 'Um serviço mudou de status.',
        icon: 'icon-192.png',
        badge: 'icon-192.png',
        tag: data.tag || 'noc-status',
        data: { url: data.url || './' }
    };
    event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
    event.notification.close();
    var url = (event.notification.data && event.notification.data.url) || './';
    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
            for (var i = 0; i < list.length; i++) {
                if ('focus' in list[i]) { list[i].focus(); return; }
            }
            return clients.openWindow(url);
        })
    );
});
