/**
 * Mensagem de lembrete/confirmação de consulta por WhatsApp. Só a ABERTURA
 * ("Oi {nome}! Aqui é a assistente da Dra. Kelly.") e o FECHO ("Até breve!") são
 * editáveis pela Kelly em Personalização; data, hora, orientações e endereço
 * seguem automáticos (variam com a modalidade e o local da consulta).
 * "a assistente da Dra. Kelly" é o padrão de propósito: quem assina é a
 * assistente, não o perfil logado.
 * Consulta no mesmo dia do envio diz "hoje" (sem dia da semana nem data).
 */
import { MODELOS_PADRAO } from './modelosMensagem.js';

function quandoLembrete({ diaSemana, data, hoje }) {
  return hoje ? 'hoje' : `${diaSemana}, ${data}`;
}

function templatePresencial({ abertura, fecho, diaSemana, data, hoje, hora, endereco, aviso, confirmada }) {
  return `${abertura} Você tem consulta ${confirmada ? 'confirmada' : 'marcada'} para ${quandoLembrete({ diaSemana, data, hoje })}, às ${hora}.

Só lembrando: como faremos avaliação física, pedimos que venha com roupas leves ou de exercício — assim a Dra. consegue fazer a avaliação com mais precisão.
${endereco ? `\nEndereço: ${endereco}\n` : ''}${aviso ? `\n${aviso}\n` : ''}
${confirmada ? 'Sua presença já está confirmada, não precisa responder.' : 'Pode confirmar sua presença?'} ${fecho}`;
}

function templateOnline({ abertura, fecho, diaSemana, data, hoje, hora, confirmada }) {
  return `${abertura} Você tem consulta ${confirmada ? 'confirmada' : 'marcada'} para ${quandoLembrete({ diaSemana, data, hoje })}, às ${hora}.

A consulta será ONLINE: a Dra. irá lhe ligar no horário agendado. Fique com o celular por perto, em um local tranquilo e com boa internet.

Qualquer imprevisto, me avise por aqui.

${fecho}`;
}

// Só 'presencial' leva o texto com endereço; qualquer outro valor cai no
// online, mesmo default do banco e de modalidadeDaPaciente().
export function templateLembrete({ modalidade, endereco, aviso, abertura, fecho, ...resto }) {
  const ab = abertura ?? `Oi ${resto.nome}! Aqui é a assistente da Dra. Kelly.`;
  const fe = fecho ?? MODELOS_PADRAO.confirmacao_fecho;
  return modalidade === 'presencial'
    ? templatePresencial({ ...resto, abertura: ab, fecho: fe, endereco, aviso })
    : templateOnline({ ...resto, abertura: ab, fecho: fe });
}
