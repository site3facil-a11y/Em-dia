/**
 * Cópia de segurança completa e simples do aplicativo Em Dia.
 * - Gera um único arquivo com contas, parcelas, categorias, receitas e configurações.
 * - Nunca inclui a senha de acesso (PIN) na cópia nem sobrescreve a senha do aparelho ao restaurar.
 * - Valida o arquivo antes de alterar qualquer dado.
 * - Controla um lembrete discreto exibido no máximo uma vez por mês.
 */
import type { Database } from 'sql.js';
import { getDb, persistirDbImediato, restaurarArquivoSqlite, validarCabecalhoSqlite } from '../db/sqlite';
import {
  uint8ArrayToBase64,
  base64ToArrayBuffer,
  exportarOuCompartilharArquivo,
  salvarArquivoNoDispositivo,
  salvarArquivoNaPastaDownloads,
  isFilesystemDisponivel,
} from './fileExport';
import { STORAGE_KEY_PIN, STORAGE_KEY_RECUPERACAO } from './senhaAcesso';

export const CHAVE_ULTIMA_COPIA_USUARIO = 'em_dia_ultima_copia_seguranca_em';
export const CHAVE_ULTIMA_COPIA_INFO = 'em_dia_ultima_copia_info_v1';
export const CHAVE_ULTIMO_LEMBRETE_COPIA = 'em_dia_ultimo_lembrete_copia_ts';
export const INTERVALO_LEMBRETE_COPIA_MS = 30 * 24 * 60 * 60 * 1000; // 30 dias (no máximo 1x por mês)

export type DestinoCopiaSeguranca = 'documentos' | 'downloads' | 'compartilhar';

export interface InfoUltimaCopia {
  criadoEm: string; // ISO 8601
  fileName: string;
  destino: DestinoCopiaSeguranca;
  localExibicao: string;
}

// Apenas configurações de preferência do app entram na cópia.
export const CHAVES_CONFIGURACAO_PERMITIDAS = [
  'contas_dark_mode',
  'em_dia_lembretes_contas',
  'em_dia_config_lembretes_vencimento',
] as const;

// Chaves estritamente proibidas (defesa em profundidade).
const CHAVES_PROIBIDAS = new Set<string>([
  STORAGE_KEY_PIN,
  STORAGE_KEY_RECUPERACAO,
  'em_dia_pin_tentativas_v1',
]);

export interface ResumoCopiaSeguranca {
  categorias: number;
  contas: number;
  parcelas: number;
  receitas: number;
}

export interface CopiaSegurancaEmDia {
  app: 'em-dia';
  formatoVersao: 1;
  criadoEm: string; // ISO 8601
  versaoApp: string;
  bancoSqliteBase64: string;
  configuracoes: Record<string, string>;
  resumo: ResumoCopiaSeguranca;
}

export interface ResultadoValidacaoCopiaValida {
  valido: true;
  copia: CopiaSegurancaEmDia;
  sqliteBuffer: ArrayBuffer;
  dataFormatada: string;
}

export interface ResultadoValidacaoCopiaInvalida {
  valido: false;
  erro: string;
}

export type ResultadoValidacaoCopia =
  | ResultadoValidacaoCopiaValida
  | ResultadoValidacaoCopiaInvalida;

export interface StorageSimples {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getStorage(custom?: StorageSimples): StorageSimples | undefined {
  if (custom) return custom;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return undefined;
}

function isChavePermitida(chave: string): boolean {
  if (CHAVES_PROIBIDAS.has(chave)) return false;
  const lower = chave.toLowerCase();
  if (lower.includes('pin') || lower.includes('senha') || lower.includes('password')) {
    return false;
  }
  return (CHAVES_CONFIGURACAO_PERMITIDAS as readonly string[]).includes(chave);
}

/**
 * Gera o nome do arquivo de cópia com a data local no formato em-dia-copia-AAAA-MM-DD.json
 */
export function gerarNomeArquivoCopia(data: Date = new Date()): string {
  const ano = data.getFullYear();
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  const dia = String(data.getDate()).padStart(2, '0');
  return `em-dia-copia-${ano}-${mes}-${dia}.json`;
}

/**
 * Formata uma data ISO para exibição amigável em português (DD/MM/AAAA).
 */
export function formatarDataCopia(dataIsoOuDate: string | Date): string {
  const d = typeof dataIsoOuDate === 'string' ? new Date(dataIsoOuDate) : dataIsoOuDate;
  if (Number.isNaN(d.getTime())) return '';
  const dia = String(d.getDate()).padStart(2, '0');
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const ano = d.getFullYear();
  return `${dia}/${mes}/${ano}`;
}

/**
 * Formata uma data ISO com hora para exibição clara (DD/MM/AAAA às HH:mm).
 */
export function formatarDataHoraCopia(dataIsoOuDate: string | Date): string {
  const d = typeof dataIsoOuDate === 'string' ? new Date(dataIsoOuDate) : dataIsoOuDate;
  if (Number.isNaN(d.getTime())) return '';
  const data = formatarDataCopia(d);
  const hora = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${data} às ${hora}:${min}`;
}

/**
 * Coleta apenas as configurações permitidas do app, nunca incluindo senha de acesso.
 */
export function extrairConfiguracoesParaCopia(
  storageCustom?: StorageSimples
): Record<string, string> {
  const store = getStorage(storageCustom);
  const configuracoes: Record<string, string> = {};
  if (!store) return configuracoes;

  for (const chave of CHAVES_CONFIGURACAO_PERMITIDAS) {
    if (!isChavePermitida(chave)) continue;
    try {
      const valor = store.getItem(chave);
      if (valor !== null && typeof valor === 'string') {
        configuracoes[chave] = valor;
      }
    } catch {}
  }

  return configuracoes;
}

/**
 * Aplica as configurações vindas da cópia sem jamais tocar na senha de acesso do aparelho.
 */
export function aplicarConfiguracoesDaCopia(
  configuracoes: Record<string, string> | undefined,
  storageCustom?: StorageSimples
): { darkModeAlterado?: boolean } {
  const store = getStorage(storageCustom);
  if (!store || !configuracoes || typeof configuracoes !== 'object') {
    return {};
  }

  let darkModeAlterado: boolean | undefined;

  for (const [chave, valor] of Object.entries(configuracoes)) {
    if (!isChavePermitida(chave)) continue;
    if (typeof valor !== 'string') continue;
    try {
      store.setItem(chave, valor);
      if (chave === 'contas_dark_mode') {
        darkModeAlterado = valor === 'true';
      }
    } catch {}
  }

  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent('em-dia-lembretes-alterados'));
      window.dispatchEvent(new CustomEvent('em-dia-config-lembretes-alterada'));
    } catch {}
  }

  return { darkModeAlterado };
}

/**
 * Conta os registros principais do banco SQLite para exibir um resumo simples na confirmação.
 */
export function contarRegistrosBanco(db: Database): ResumoCopiaSeguranca {
  const contar = (tabela: string): number => {
    try {
      const res = db.exec(`SELECT COUNT(*) FROM ${tabela};`);
      return Number(res?.[0]?.values?.[0]?.[0] || 0);
    } catch {
      return 0;
    }
  };

  return {
    categorias: contar('categorias'),
    contas: contar('contas'),
    parcelas: contar('parcelas'),
    receitas: contar('receitas'),
  };
}

/**
 * Monta o objeto serializável da cópia de segurança a partir do binário SQLite.
 */
export function montarCopiaSeguranca(
  binarySqlite: Uint8Array,
  opcoes?: {
    versaoApp?: string;
    storage?: StorageSimples;
    agora?: Date;
    resumo?: ResumoCopiaSeguranca;
  }
): CopiaSegurancaEmDia {
  const agora = opcoes?.agora || new Date();
  const versaoApp =
    opcoes?.versaoApp ||
    (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '10.0.43');

  return {
    app: 'em-dia',
    formatoVersao: 1,
    criadoEm: agora.toISOString(),
    versaoApp,
    bancoSqliteBase64: uint8ArrayToBase64(binarySqlite),
    configuracoes: extrairConfiguracoesParaCopia(opcoes?.storage),
    resumo: opcoes?.resumo || {
      categorias: 0,
      contas: 0,
      parcelas: 0,
      receitas: 0,
    },
  };
}

/**
 * Valida o texto de um arquivo escolhido pelo usuário ANTES de alterar qualquer dado.
 */
export function validarCopiaSeguranca(conteudoTexto: string): ResultadoValidacaoCopia {
  const msgPadrao =
    'Este arquivo não é uma cópia válida do Em Dia. Nenhum dado foi alterado.';

  if (!conteudoTexto || !conteudoTexto.trim()) {
    return { valido: false, erro: msgPadrao };
  }

  let parsed: any;
  try {
    parsed = JSON.parse(conteudoTexto);
  } catch {
    return { valido: false, erro: msgPadrao };
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    parsed.app !== 'em-dia' ||
    parsed.formatoVersao !== 1 ||
    typeof parsed.criadoEm !== 'string' ||
    typeof parsed.bancoSqliteBase64 !== 'string' ||
    !parsed.bancoSqliteBase64.trim()
  ) {
    return { valido: false, erro: msgPadrao };
  }

  const dataFormatada = formatarDataCopia(parsed.criadoEm);
  if (!dataFormatada) {
    return { valido: false, erro: msgPadrao };
  }

  let sqliteBuffer: ArrayBuffer;
  try {
    sqliteBuffer = base64ToArrayBuffer(parsed.bancoSqliteBase64);
  } catch {
    return { valido: false, erro: msgPadrao };
  }

  if (!validarCabecalhoSqlite(sqliteBuffer)) {
    return { valido: false, erro: msgPadrao };
  }

  // Sanitiza configurações garantindo que nenhuma chave de senha entre mesmo se o arquivo foi editado
  const configsLimpas: Record<string, string> = {};
  if (parsed.configuracoes && typeof parsed.configuracoes === 'object') {
    for (const [k, v] of Object.entries(parsed.configuracoes)) {
      if (isChavePermitida(k) && typeof v === 'string') {
        configsLimpas[k] = v;
      }
    }
  }

  const resumoBruto = parsed.resumo && typeof parsed.resumo === 'object' ? parsed.resumo : {};
  const copia: CopiaSegurancaEmDia = {
    app: 'em-dia',
    formatoVersao: 1,
    criadoEm: parsed.criadoEm,
    versaoApp: typeof parsed.versaoApp === 'string' ? parsed.versaoApp : '',
    bancoSqliteBase64: parsed.bancoSqliteBase64,
    configuracoes: configsLimpas,
    resumo: {
      categorias: Number(resumoBruto.categorias) || 0,
      contas: Number(resumoBruto.contas) || 0,
      parcelas: Number(resumoBruto.parcelas) || 0,
      receitas: Number(resumoBruto.receitas) || 0,
    },
  };

  return {
    valido: true,
    copia,
    sqliteBuffer,
    dataFormatada,
  };
}

/**
 * Registra a data e, quando disponível, o nome do arquivo e o local onde a cópia foi guardada.
 */
export function registrarCopiaRealizada(
  storageCustom?: StorageSimples,
  agora: Date = new Date(),
  infoLocal?: {
    fileName: string;
    destino: DestinoCopiaSeguranca;
    localExibicao: string;
  }
): void {
  const store = getStorage(storageCustom);
  if (!store) return;
  try {
    store.setItem(CHAVE_ULTIMA_COPIA_USUARIO, agora.toISOString());
    store.setItem(CHAVE_ULTIMO_LEMBRETE_COPIA, String(agora.getTime()));
    if (infoLocal) {
      const info: InfoUltimaCopia = {
        criadoEm: agora.toISOString(),
        fileName: infoLocal.fileName,
        destino: infoLocal.destino,
        localExibicao: infoLocal.localExibicao,
      };
      store.setItem(CHAVE_ULTIMA_COPIA_INFO, JSON.stringify(info));
    }
  } catch {}
}

/**
 * Retorna a data ISO da última cópia de segurança manual (ou null se nunca fez).
 */
export function obterDataUltimaCopia(storageCustom?: StorageSimples): string | null {
  const store = getStorage(storageCustom);
  if (!store) return null;
  try {
    const val = store.getItem(CHAVE_ULTIMA_COPIA_USUARIO);
    return val && val.trim() ? val : null;
  } catch {
    return null;
  }
}

/**
 * Retorna os detalhes (data, nome do arquivo e local) da última cópia de segurança manual.
 */
export function obterInfoUltimaCopia(storageCustom?: StorageSimples): InfoUltimaCopia | null {
  const store = getStorage(storageCustom);
  if (!store) return null;
  try {
    const raw = store.getItem(CHAVE_ULTIMA_COPIA_INFO);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as InfoUltimaCopia;
    if (
      !parsed ||
      typeof parsed.criadoEm !== 'string' ||
      typeof parsed.fileName !== 'string' ||
      typeof parsed.localExibicao !== 'string'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Indica se deve mostrar o lembrete mensal discreto de cópia de segurança.
 * Só retorna true se nunca fez ou fez há 30+ dias, e não foi exibido nos últimos 30 dias.
 */
export function deveMostrarLembreteCopia(
  storageCustom?: StorageSimples,
  agoraMs: number = Date.now()
): boolean {
  const store = getStorage(storageCustom);
  if (!store) return false;

  try {
    const ultimoLembrete = parseInt(store.getItem(CHAVE_ULTIMO_LEMBRETE_COPIA) || '0', 10);
    if (ultimoLembrete > 0 && agoraMs - ultimoLembrete < INTERVALO_LEMBRETE_COPIA_MS) {
      return false;
    }

    const ultimaCopiaIso = store.getItem(CHAVE_ULTIMA_COPIA_USUARIO);
    if (!ultimaCopiaIso) {
      return true;
    }

    const ultimaCopiaMs = new Date(ultimaCopiaIso).getTime();
    if (Number.isNaN(ultimaCopiaMs)) {
      return true;
    }

    return agoraMs - ultimaCopiaMs >= INTERVALO_LEMBRETE_COPIA_MS;
  } catch {
    return false;
  }
}

/**
 * Marca que o lembrete mensal foi exibido/fechado para não aparecer novamente por 30 dias.
 */
export function marcarLembreteCopiaVisto(
  storageCustom?: StorageSimples,
  agoraMs: number = Date.now()
): void {
  const store = getStorage(storageCustom);
  if (!store) return;
  try {
    store.setItem(CHAVE_ULTIMO_LEMBRETE_COPIA, String(agoraMs));
  } catch {}
}

/**
 * Gera o arquivo único de cópia de segurança e salva no destino escolhido:
 * - 'documentos': grava direto na pasta Documentos do celular (ou download no navegador)
 * - 'downloads': grava direto na pasta Downloads do celular (com fallback honesto para Documentos)
 * - 'compartilhar': abre o compartilhamento do celular (WhatsApp, e-mail, Drive ou arquivos)
 */
export async function salvarCopiaEmDestino(
  destino: DestinoCopiaSeguranca,
  versaoApp?: string
): Promise<{
  fileName: string;
  dataFormatada: string;
  destinoEfetivo: DestinoCopiaSeguranca;
  localExibicao: string;
  resumo: ResumoCopiaSeguranca;
}> {
  await persistirDbImediato();
  const db = await getDb();
  const binaryArray = db.export();

  if (!binaryArray || binaryArray.length === 0) {
    throw new Error('Não foi possível preparar a cópia de segurança.');
  }

  const agora = new Date();
  const resumo = contarRegistrosBanco(db);
  const copia = montarCopiaSeguranca(binaryArray, { versaoApp, agora, resumo });
  const fileName = gerarNomeArquivoCopia(agora);
  const conteudoJson = JSON.stringify(copia);
  const mimeType = 'application/json;charset=utf-8;';

  let destinoEfetivo: DestinoCopiaSeguranca = destino;
  let localExibicao = 'Pasta Downloads do navegador';

  if (destino === 'documentos') {
    await salvarArquivoNoDispositivo({ fileName, data: conteudoJson, mimeType });
    localExibicao = isFilesystemDisponivel() ? 'Pasta Documentos' : 'Pasta Downloads do navegador';
  } else if (destino === 'downloads') {
    const res = await salvarArquivoNaPastaDownloads({ fileName, data: conteudoJson, mimeType });
    if (res.pastaReal === 'downloads') {
      destinoEfetivo = 'downloads';
      localExibicao = 'Pasta Downloads';
    } else if (res.pastaReal === 'documentos') {
      destinoEfetivo = 'documentos';
      localExibicao = 'Pasta Documentos';
    } else {
      destinoEfetivo = 'downloads';
      localExibicao = 'Pasta Downloads do navegador';
    }
  } else {
    await exportarOuCompartilharArquivo({
      fileName,
      data: conteudoJson,
      mimeType,
      dialogTitle: 'Guardar cópia de segurança',
      title: `Cópia Em Dia - ${formatarDataCopia(agora)}`,
    });
    localExibicao = isFilesystemDisponivel()
      ? 'Compartilhado (WhatsApp, e-mail ou arquivos)'
      : 'Pasta Downloads do navegador';
  }

  registrarCopiaRealizada(undefined, agora, {
    fileName,
    destino: destinoEfetivo,
    localExibicao,
  });

  return {
    fileName,
    dataFormatada: formatarDataCopia(agora),
    destinoEfetivo,
    localExibicao,
    resumo,
  };
}

/**
 * Gera o arquivo único de cópia de segurança e abre o compartilhamento do celular (ou download no navegador).
 */
export async function criarECompartilharCopiaSeguranca(versaoApp?: string): Promise<{
  fileName: string;
  dataFormatada: string;
  localExibicao: string;
  resumo: ResumoCopiaSeguranca;
}> {
  const resultado = await salvarCopiaEmDestino('compartilhar', versaoApp);
  return {
    fileName: resultado.fileName,
    dataFormatada: resultado.dataFormatada,
    localExibicao: resultado.localExibicao,
    resumo: resultado.resumo,
  };
}

/**
 * Restaura uma cópia já validada: primeiro substitui o banco SQLite com segurança e,
 * só depois de dar certo, aplica as configurações (sem tocar na senha de acesso).
 */
export async function restaurarCopiaSeguranca(
  validada: ResultadoValidacaoCopiaValida
): Promise<{ dataFormatada: string; darkModeAlterado?: boolean }> {
  await restaurarArquivoSqlite(validada.sqliteBuffer);
  const { darkModeAlterado } = aplicarConfiguracoesDaCopia(validada.copia.configuracoes);
  return {
    dataFormatada: validada.dataFormatada,
    darkModeAlterado,
  };
}
