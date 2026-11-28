// Interações do formulário de checkout: máscara de CPF enquanto digita
// e trava do botão de envio; o servidor já garante idempotência pela
// idempotency_key; aqui é só a resposta visual do clique.
(function () {
  var form = document.querySelector('[data-form-checkout]');
  if (!form) return;

  var cpf = form.querySelector('[data-cpf]');
  if (cpf) {
    cpf.addEventListener('input', function () {
      // Conta os dígitos antes do cursor para restaurá-lo depois da
      // reformatação; sem isso, editar no meio joga o cursor pro fim e
      // embaralha os dígitos seguintes.
      var digitosAntes = cpf.value
        .slice(0, cpf.selectionStart)
        .replace(/\D/g, '').length;
      var digitos = cpf.value.replace(/\D/g, '').slice(0, 11);
      var mascara = '';
      for (var i = 0; i < digitos.length; i++) {
        if (i === 3 || i === 6) mascara += '.';
        if (i === 9) mascara += '-';
        mascara += digitos[i];
      }
      cpf.value = mascara;
      var pos = 0;
      var vistos = 0;
      while (pos < mascara.length && vistos < digitosAntes) {
        if (/\d/.test(mascara[pos])) vistos++;
        pos++;
      }
      cpf.setSelectionRange(pos, pos);
    });
  }

  // O evento submit só dispara quando a validação nativa passa; botão
  // travado não impede o usuário de corrigir um campo inválido.
  form.addEventListener('submit', function () {
    var botao = form.querySelector('[data-submit]');
    if (botao) {
      botao.disabled = true;
      botao.textContent = 'Gerando Pix…';
    }
  });
})();
