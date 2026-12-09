// Service worker do NOC Mobile: recebe o push enviado pelo GitHub Actions
// (quando um serviço muda de status, ou na hora de uma lição do Gustavo)
// e mostra a notificação no celular. Sem ele, o navegador não tem como
// exibir o push. Não faz mais nada: não lê status, não envia dados, só
// mostra a notificação e abre a página.
self.addEventListener('push', function (event) {
    var data = {};
    try { data = event.data ? event.data.json() : {}; } catch (e) { /* mantém o padrão */ }
    var title = data.title || 'Monitor de Serviços';
    var options = {
        body: data.body || 'Um serviço mudou de status.',
        icon: 'icon-192.png',
        badge: 'icon-192.png',
        tag: data.tag || 'noc-status',
        renotify: true,
        data: { url: data.url || './', licaoId: data.licaoId || null },
        actions: data.actions || []
    };
    event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
    event.notification.close();
    var data = event.notification.data || {};
    var url = data.url || './';
    // "Fiz" na notificação da lição: abre a página marcando a lição como
    // feita (a página lê ?feita= e grava no celular). "Ainda não" ou o
    // toque no corpo só abre a página.
    if (event.action === 'fez' && data.licaoId) {
        url += (url.indexOf('?') === -1 ? '?' : '&') + 'feita=' + encodeURIComponent(data.licaoId);
        event.waitUntil(clients.openWindow(url));
        return;
    }
    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
            for (var i = 0; i < list.length; i++) {
                if ('focus' in list[i]) { list[i].focus(); return; }
            }
            return clients.openWindow(url);
        })
    );
});
