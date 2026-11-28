// Interações da página do pedido: polling do status, botão de copiar o
// código Pix e travas de formulário.
(function () {
  var root = document.querySelector('[data-pedido]');
  if (!root) return;

  var orderId = root.getAttribute('data-order-id');
  var status = root.getAttribute('data-status');
  var attemptStatus = root.getAttribute('data-attempt-status');
  var TERMINAIS = ['approved', 'declined', 'failed', 'cancelled'];

  // Botão "copiar" do código Pix: confirma por alguns segundos e volta
  // ao rótulo original. Fora de contexto seguro (http), navigator.clipboard
  // não existe — o fallback é selecionar o campo para cópia manual.
  var botao = document.querySelector('[data-copiar-pix]');
  var campo = document.querySelector('.pix__code');
  if (botao && campo) {
    var rotuloOriginal = botao.textContent;
    botao.addEventListener('click', function () {
      function confirmar(rotulo) {
        botao.textContent = rotulo;
        botao.classList.add('copiado');
        setTimeout(function () {
          botao.textContent = rotuloOriginal;
          botao.classList.remove('copiado');
        }, 2000);
      }
      campo.select();
      var copiar = navigator.clipboard
        ? navigator.clipboard.writeText(campo.value)
        : Promise.reject();
      copiar
        .then(function () {
          confirmar('Copiado!');
        })
        .catch(function () {
          confirmar(
            document.execCommand('copy')
              ? 'Copiado!'
              : 'Selecione o código e copie',
          );
        });
    });
  }

  // Retentativa de cobrança: trava o botão no submit para o comprador
  // não disparar duas cobranças com duplo clique.
  var formRetry = document.querySelector('[data-form-retry]');
  if (formRetry) {
    formRetry.addEventListener('submit', function () {
      var botaoRetry = formRetry.querySelector('[data-submit]');
      if (botaoRetry) {
        botaoRetry.disabled = true;
        botaoRetry.textContent = 'Gerando nova cobrança…';
      }
    });
  }

  // Pedido já finalizado: nada a acompanhar — o polling só roda enquanto
  // a página pode mudar de estado.
  if (TERMINAIS.indexOf(status) !== -1) return;

  // Sai com um fade curto antes de recarregar — a troca de status parece
  // contínua em vez de um recarregamento seco.
  function recarregarSuave() {
    root.classList.add('saindo');
    setTimeout(function () {
      window.location.reload();
    }, 260);
  }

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
          recarregarSuave();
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

  // Botões do simulador de notificações (só dev): POSTa o outcome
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
          recarregarSuave();
        })
        .catch(function () {
          botaoSim.disabled = false;
        });
    });
  }
})();
