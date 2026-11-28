// Polling do status do pedido: a página recarrega quando o estado muda no
// servidor (aprovação/recusa chegam pelo webhook — Task 7/8).
(function () {
  var root = document.querySelector('[data-pedido]');
  if (!root) return;

  var orderId = root.getAttribute('data-order-id');
  var status = root.getAttribute('data-status');
  var attemptStatus = root.getAttribute('data-attempt-status');
  var TERMINAIS = ['approved', 'declined', 'failed', 'cancelled'];

  // Pedido já finalizado: nada a acompanhar.
  if (TERMINAIS.indexOf(status) !== -1) return;

  async function verificar() {
    try {
      var res = await fetch('/api/pedidos/' + orderId + '/status', {
        headers: { accept: 'application/json' },
      });
      // Resposta não-2xx é transitória (deploy, 5xx pontual): ignora e
      // segue para o reagendamento — não pode matar o polling.
      if (res.ok) {
        var dados = await res.json();
        if (
          dados.status !== status ||
          dados.attemptStatus !== attemptStatus
        ) {
          window.location.reload();
          return;
        }
      }
    } catch {
      // Falha de rede momentânea: tenta de novo no próximo ciclo.
    }
    if (TERMINAIS.indexOf(status) === -1) {
      setTimeout(verificar, 3000);
    }
  }

  setTimeout(verificar, 3000);

  // Botões do simulador de notificações (Task 8, só dev): POSTa o outcome
  // e recarrega — o novo status já foi aplicado pelo webhook no POST.
  var botoesSim = document.querySelectorAll('[data-simulate]');
  for (var i = 0; i < botoesSim.length; i++) {
    botoesSim[i].addEventListener('click', function (evento) {
      var botaoSim = evento.currentTarget;
      botaoSim.disabled = true;
      fetch('/api/pedidos/' + orderId + '/simulate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          outcome: botaoSim.getAttribute('data-simulate'),
        }),
      })
        .then(function () {
          window.location.reload();
        })
        .catch(function () {
          botaoSim.disabled = false;
        });
    });
  }

  // Botão "copiar" do código Pix.
  var botao = document.querySelector('[data-copiar-pix]');
  var campo = document.querySelector('.pix__code');
  if (botao && campo) {
    botao.addEventListener('click', function () {
      campo.select();
      var copiar = navigator.clipboard
        ? navigator.clipboard.writeText(campo.value)
        : Promise.reject();
      copiar
        .then(function () {
          botao.textContent = 'Código copiado!';
        })
        .catch(function () {
          document.execCommand('copy');
          botao.textContent = 'Código copiado!';
        });
    });
  }
})();
