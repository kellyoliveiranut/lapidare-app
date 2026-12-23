/**
 * Fonte única do texto de convite / acesso da paciente.
 *
 * Antes este texto existia em três cópias divergentes — PacientePerfil
 * (enviarAcessoWhatsApp, dois ramos) e Cadastrar (mensagemWhats), esta última
 * com redação própria ("Oi {nome}! 😊", "app de acompanhamento nutricional").
 * A base canônica é a de PacientePerfil; a variante de Cadastrar foi descartada.
 * Qualquer ajuste de redação acontece só aqui.
 *
 * Devolve texto puro, sem encode. Quem monta URL de wa.me aplica
 * encodeURIComponent no resultado.
 */

// Dica curta de instalação do PWA (era um passo a passo de ~15 linhas: as pacientes
// não chegavam ao fim e não entendiam o acesso; pedido de 2026-12-23). Mantém os
// mesmos gestos do texto antigo, em uma linha por aparelho.
const DICA_INSTALACAO = `Dica: instale o app na tela do celular para receber os avisos.
iPhone (Safari): botão compartilhar > "Adicionar à Tela de Início".
Android (Chrome): menu ⋮ > "Instalar app".`;

/**
 * Monta a mensagem completa de acesso ao app.
 *
 * Texto curto (2026-12-23): 1) criar a senha, 2) entrar sempre, dica de
 * instalação em duas linhas, convite a responder se houver dúvida. (A orientação
 * de uso diário já tinha saído a pedido da Kelly; `objetivo` segue no parâmetro
 * por compatibilidade com quem chama.)
 *
 * @param primeiroNome  primeiro nome da paciente
 * @param objetivo      pacientes.objetivo (ou pacientes_pendentes.objetivo).
 *                      'Oncologia' liga a orientação de tratamento; qualquer
 *                      outro valor, inclusive null, cai na orientação padrão.
 * @param link          sem conta: /signup-paciente/{nutri_id}/{token};
 *                      com conta: URL do app (origin).
 * @param temConta      false = precisa criar senha; true = já tem login.
 * @returns {string}    texto pronto, sem encode
 */
export function mensagemAcesso({ primeiroNome, objetivo, link, temConta = false }) {
  // Link do aplicativo (login): mesma origem do link recebido.
  let linkApp = link ?? '';
  if (!temConta) {
    try { linkApp = new URL(link).origin + '/login'; } catch { linkApp = ''; }
  }

  if (temConta) {
    return `Olá, ${primeiroNome}! Para entrar no app do Essentia, toque aqui:\n${link ?? ''}\n\n` +
      `Use o seu e-mail e a sua senha. Esqueceu a senha? Toque em "Esqueci minha senha".\n\n` +
      `${DICA_INSTALACAO}`;
  }
  return `Olá, ${primeiroNome}! Aqui é a equipe da Dra. Kelly Oliveira. Seu acesso ao app do Essentia está pronto.\n\n` +
    `1) Crie sua senha (só na primeira vez). Toque aqui:\n${link ?? ''}\n\n` +
    `2) Depois, para entrar sempre, use este link:\n${linkApp}\n` +
    `Seu e-mail e a senha que você criou.\n\n` +
    `${DICA_INSTALACAO}\n\n` +
    `Ficou com dúvida? É só responder aqui.`;
}

/**
 * Mensagem de senha definida PELA NUTRI — caminho de EXCEÇÃO, para quando o
 * e-mail de redefinição não chega: e-mail do cadastro divergente do e-mail de
 * auth.users, ou conta de cadastro manual, cujo endereço é sintético.
 *
 * Função própria e não um `temConta` a mais em mensagemAcesso(): as duas frases
 * daquele ramo ficariam mentindo aqui. Lá se diz "a senha que você criou" — e
 * esta ela não criou — e se manda usar "Esqueci minha senha", que cai
 * exatamente no e-mail que não chega. Errado nos dois pontos.
 *
 * Sem DICA_INSTALACAO e sem orientacaoDeUso DE PROPÓSITO: quem recebe isto já
 * usa o app, e a senha não pode se perder no meio de um texto longo de duas
 * telas. É a única mensagem deste arquivo que carrega uma credencial.
 *
 * @param primeiroNome  primeiro nome da paciente
 * @param link          URL do app (origin) — ela já tem conta, então é login
 * @param senha         a senha em texto puro, recém-gerada pelo servidor
 * @param emailLogin    o e-mail de auth.users, que é o que de fato entra
 * @param sintetico     true = endereço @essentia.local, só telefone serve
 * @returns {string}    texto pronto, sem encode
 */
export function mensagemSenhaDefinida({ primeiroNome, link, senha, emailLogin, sintetico = false }) {
  // O login por telefone foi retirado: só o e-mail entra (mesmo o interno).
  const comoEntrar = `Entre com o e-mail ${emailLogin} e esta senha:`;

  return `Olá, ${primeiroNome}! Criei uma senha nova para o seu acesso ao app do Essentia.\n\n`
    + `${link ?? ''}\n\n`
    + `${comoEntrar}\n\n`
    + `${senha}\n\n`
    + `Guarde essa senha. Qualquer dúvida, é só me chamar por aqui.`;
}


/**
 * Convite para o CUIDADOR da paciente criar o próprio acesso. Texto puro.
 * O link serve só para criar a senha; depois ele entra pelo link do app (/login)
 * com o e-mail e a senha.
 *
 * @param primeiroNome         primeiro nome do cuidador
 * @param pacientePrimeiroNome primeiro nome da paciente
 * @param link                 /cuidador/{token}
 */
export function mensagemConviteCuidador({ primeiroNome, pacientePrimeiroNome, link }) {
  let linkApp = '';
  try { linkApp = new URL(link).origin + '/login'; } catch { linkApp = ''; }
  return `Olá, ${primeiroNome}! Aqui é a equipe da Dra. Kelly Oliveira. ` +
    `A ${pacientePrimeiroNome} indicou você para acompanhar o cuidado dela pelo app do Essentia.\n\n` +
    `1) Crie sua senha (só na primeira vez). Toque aqui:\n${link ?? ''}\n\n` +
    `2) Depois, para entrar sempre, use este link:\n${linkApp}\n` +
    `Seu e-mail e a senha que você criou.\n\n` +
    `${DICA_INSTALACAO}\n\n` +
    `Ficou com dúvida? É só responder aqui.`;
}
