// Interações do formulário de checkout: máscara de CPF enquanto digita
// e trava do botão de envio — o servidor já garante idempotência pela
// idempotency_key; aqui é só a resposta visual do clique.
(function () {
  var form = document.querySelector('[data-form-checkout]');
  if (!form) return;

  var cpf = form.querySelector('[data-cpf]');
  if (cpf) {
    cpf.addEventListener('input', function () {
      var digitos = cpf.value.replace(/\D/g, '').slice(0, 11);
      var mascara = '';
      for (var i = 0; i < digitos.length; i++) {
        if (i === 3 || i === 6) mascara += '.';
        if (i === 9) mascara += '-';
        mascara += digitos[i];
      }
      cpf.value = mascara;
    });
  }

  // O evento submit só dispara quando a validação nativa passa — botão
  // travado não impede o usuário de corrigir um campo inválido.
  form.addEventListener('submit', function () {
    var botao = form.querySelector('[data-submit]');
    if (botao) {
      botao.disabled = true;
      botao.textContent = 'Gerando Pix…';
    }
  });
})();
