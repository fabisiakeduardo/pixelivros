import PDFDocument from 'pdfkit';

import type { Produto } from '../orders/service.js';

export interface EbookPdfInput {
  /** Nome do comprador — aparece no rodapé de licenciamento. */
  buyerName: string;
  orderId: string;
  product: Produto;
}

const AUTOR = 'Pixelivros Editora';
const SUBTITULO =
  'O passo a passo para implementar e operar cobranças via Pix';

interface Capitulo {
  titulo: string;
  paragrafos: string[];
}

// Conteúdo do e-book vendido pela loja. Mantido em dados (não em código)
// para facilitar revisões editoriais futuras.
const CAPITULOS: Capitulo[] = [
  {
    titulo: '1. O que é o Pix',
    paragrafos: [
      'O Pix é o sistema de pagamentos instantâneos do Banco Central do Brasil, lançado em novembro de 2020. Ele permite transferências entre contas em poucos segundos, a qualquer hora do dia, todos os dias do ano — inclusive fins de semana e feriados.',
      'Diferente do boleto, que pode levar até dois dias úteis para compensar, e do cartão, que repassa o valor ao lojista em semanas, o Pix liquida a transação quase em tempo real e com custo baixo ou zero para o recebedor pessoa jurídica.',
      'Para quem vende produtos digitais, essa combinação de rapidez e custo transformou o checkout: o comprador paga, o sistema confirma e a entrega acontece em segundos, sem intervenção manual.',
    ],
  },
  {
    titulo: '2. Como funciona uma cobrança Pix',
    paragrafos: [
      'Uma cobrança Pix começa com a geração de um código — o famoso "copia e cola" — ou de um QR Code que o representa visualmente. Esse código carrega o valor, o recebedor e um identificador único da transação.',
      'O comprador abre o aplicativo do banco, cola o código ou aponta a câmera para o QR Code, confere os dados e confirma. O banco pagador envia os fundos, o banco recebedor liquida e o gateway de pagamento notifica a loja por um webhook.',
      'É o webhook — e não a tela do comprador — que confirma o pagamento. Aplicações bem construídas tratam a confirmação de forma idempotente, pois o gateway pode reenviar a mesma notificação em caso de timeout ou falha de rede.',
    ],
  },
  {
    titulo: '3. Implementando o checkout',
    paragrafos: [
      'O fluxo mínimo de um checkout Pix tem três etapas: criar o pedido com uma chave de idempotência (para que um duplo clique não gere duas cobranças), registrar a cobrança no gateway e exibir o código Pix ao comprador.',
      'Com a cobrança criada, a página do pedido entra em modo de espera: consulta periódica ao status ou notificação em tempo real. Quando o webhook de aprovação chega, o pedido muda para aprovado e o produto é liberado.',
      'Recusas e falhas fazem parte da vida real. Um bom checkout prevê a retentativa no mesmo pedido, gerando uma nova tentativa de cobrança sem duplicar a compra — e sem perder o histórico do que já aconteceu.',
    ],
  },
  {
    titulo: '4. Segurança e boas práticas',
    paragrafos: [
      'Sempre verifique a assinatura dos webhooks antes de aplicar qualquer mudança de estado. Uma notificação falsa de pagamento é a fraude mais simples de tentar — e a mais fácil de bloquear com verificação HMAC.',
      'Guarde a resposta crua do gateway em cada tentativa de pagamento. Quando algo sai errado, esse registro é a diferença entre diagnosticar em minutos e passar dias especulando.',
      'Nunca exponha dados do comprador além do necessário: exiba apenas o que a página do pedido precisa e entregue o produto somente após a confirmação registrada em banco.',
    ],
  },
];

/**
 * Monta o PDF do e-book: capa, capítulos e rodapé de licenciamento em
 * todas as páginas. Retorna o documento já escrito, mas NÃO finalizado —
 * o chamador faz `doc.pipe(res); doc.end()` para dar flush no stream.
 */
export function renderEbookPdf({
  buyerName,
  orderId,
  product,
}: EbookPdfInput): PDFKit.PDFDocument {
  // bufferPages mantém as páginas em memória até o end(): permite voltar
  // e carimbar o rodapé de licenciamento depois de escrever o conteúdo.
  const doc = new PDFDocument({
    size: 'A4',
    bufferPages: true,
    info: {
      Title: product.title,
      Author: AUTOR,
      Subject: product.description,
      Creator: 'Pixelivros',
    },
  });

  // --- Capa ---
  doc.moveDown(8);
  doc
    .font('Helvetica-Bold')
    .fontSize(28)
    .text(product.title, { align: 'center' });
  doc.moveDown(1);
  doc.font('Helvetica').fontSize(14).fillColor('#444444').text(SUBTITULO, {
    align: 'center',
  });
  doc.moveDown(4);
  doc.fontSize(12).fillColor('#000000').text(AUTOR, { align: 'center' });

  // --- Capítulos ---
  for (const capitulo of CAPITULOS) {
    doc.addPage();
    doc
      .font('Helvetica-Bold')
      .fontSize(18)
      .fillColor('#000000')
      .text(capitulo.titulo);
    doc.moveDown(0.8);
    for (const paragrafo of capitulo.paragrafos) {
      doc
        .font('Helvetica')
        .fontSize(11)
        .fillColor('#222222')
        .text(paragrafo, { align: 'justify', lineGap: 3 });
      doc.moveDown(0.8);
    }
  }

  // --- Rodapé de licenciamento em todas as páginas ---
  // Quebras de linha vindas do nome do comprador quebrariam o layout do
  // rodapé (text() com lineBreak: false escreveria fora da margem).
  const nomeSeguro = buyerName.replace(/[\r\n]+/g, ' ');
  const rodape = `Licenciado para ${nomeSeguro} — pedido ${orderId}`;
  const { start, count } = doc.bufferedPageRange();
  for (let i = start; i < start + count; i++) {
    doc.switchToPage(i);
    // O rodapé fica abaixo da margem inferior: sem zerá-la, o text()
    // dispararia uma quebra de página automática a cada carimbo.
    const margemOriginal = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor('#888888')
      .text(rodape, doc.page.margins.left, doc.page.height - 50, {
        width: doc.page.width - doc.page.margins.left - doc.page.margins.right,
        align: 'center',
        lineBreak: false,
      });
    doc.page.margins.bottom = margemOriginal;
  }

  return doc;
}
