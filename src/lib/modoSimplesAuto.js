/**
 * Modo simples automático (pedido de 2026-12-23): paciente com MAIS de 50 anos
 * entra sozinha no modo simples. A nutri/secretária ainda pode ligar ou
 * desligar na ficha; essa escolha manual (pacientes.modo_simples_manual) vale
 * mais que a regra da idade. Funções puras — a idade é calculada na hora, então
 * quem faz 51 anos entra no modo simples no dia do aniversário, sem rotina.
 */
export const IDADE_LIMITE_MODO_SIMPLES = 50; // "mais de 50" = 51 anos completos ou mais

/** Idade em anos completos a partir de 'YYYY-MM-DD'; null se não houver data válida. */
export function idadeEmAnos(nascimento, hoje = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(nascimento ?? ''));
  if (!m) return null;
  const [a, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mes < 1 || mes > 12 || d < 1 || d > 31) return null;
  let idade = hoje.getFullYear() - a;
  const fezAniversario = (hoje.getMonth() + 1 > mes) || (hoje.getMonth() + 1 === mes && hoje.getDate() >= d);
  if (!fezAniversario) idade -= 1;
  return idade >= 0 && idade < 130 ? idade : null;
}

/**
 * 'manual' (alguém ligou/desligou na ficha), 'idade' (automático por ter mais de
 * 50 anos) ou 'padrao' (app completo).
 */
export function origemModoSimples(p, hoje = new Date()) {
  if (p?.modo_simples_manual === true || p?.modo_simples_manual === false) return 'manual';
  // Fichas antigas (coluna nova ainda não existe no banco): a escolha antiga vale.
  if (p?.modo_simples === true) return 'manual';
  const idade = idadeEmAnos(p?.nascimento, hoje);
  return idade != null && idade > IDADE_LIMITE_MODO_SIMPLES ? 'idade' : 'padrao';
}

export function modoSimplesAtivo(p, hoje = new Date()) {
  if (p?.modo_simples_manual === true) return true;
  if (p?.modo_simples_manual === false) return false;
  return origemModoSimples(p, hoje) !== 'padrao';
}
