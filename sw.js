// Service worker do NOC Mobile: recebe o push enviado pelo GitHub Actions
// (quando um serviço muda de status, ou na hora de uma lição do Gustavo)
// e mostra a notificação no celular. Sem ele, o navegador não tem como
// exibir o push. Não faz mais nada: não lê status, não envia dados, só
// mostra a notificação e abre a página ou o formulário de comprovação.
// "Fiz" na notificação da lição abre o formulário do Google para enviar
// a foto da lição feita — não marca a lição como feita.
var URL_FORM_COMPROVANTE = 'https://docs.google.com/forms/d/e/1FAIpQLSc_scPvOK9FKYrbzlg0Gf9DMqOVxBHKC7c8LxjtYkehxw4OBw/viewform';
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
    // "Fiz" na notificação da lição: abre DIRETO o formulário de
    // comprovação com foto — não marca a lição como feita. A foto é
    // obrigatória e só vale depois que o Fabio confirmar. "Ainda não"
    // ou o toque no corpo só abre a página de lições.
    if (event.action === 'fez') {
        event.waitUntil(clients.openWindow(URL_FORM_COMPROVANTE));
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
