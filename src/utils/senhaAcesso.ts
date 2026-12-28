/**
 * Gerenciamento local e protegido da senha de acesso (PIN de 4 a 6 dígitos).
 * - A senha nunca é salva em texto puro e nunca é enviada para nenhum servidor.
 * - Usa PBKDF2-SHA256 com salt aleatório de 16 bytes (Web Crypto API).
 * - Senha errada nunca apaga ou altera dados do aplicativo.
 */
import { Capacitor } from '@capacitor/core';

export const STORAGE_KEY_PIN = 'em_dia_pin_lock_v1';
export const STORAGE_KEY_RECUPERACAO = 'em_dia_pin_recuperacao_v1';
const STORAGE_KEY_TENTATIVAS = 'em_dia_pin_tentativas_v1';
const PBKDF2_ITERATIONS = 100_000;
const MAX_TENTATIVAS_ANTES_PAUSA = 5;
const PAUSA_BASE_MS = 15_000;
export const CODIGO_RECUPERACAO_VALIDADE_MS = 15 * 60 * 1000; // 15 minutos
export const MAX_TENTATIVAS_CODIGO = 5;

export interface ConfigSenhaAcesso {
  version: 1;
  saltBase64: string;
  hashBase64: string;
  iterations: number;
  length: number; // 4, 5 ou 6
  biometriaAtiva: boolean;
  emailRecuperacao?: string;
}

interface EstadoCodigoRecuperacao {
  saltBase64: string;
  hashBase64: string;
  expiraEmMs: number;
  tentativas: number;
}

interface EstadoTentativas {
  erros: number;
  bloqueadoAteMs: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getStorage(custom?: StorageLike): StorageLike {
  if (custom) return custom;
  return window.localStorage;
}

function bytesParaBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ParaBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function compararTempoConstante(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function validarFormatoSenha(senha: string): boolean {
  return /^\d{4,6}$/.test(senha);
}

export function validarFormatoEmail(email: string): boolean {
  const limpo = email.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(limpo);
}

export function mascararEmail(email: string): string {
  const limpo = email.trim();
  const partes = limpo.split('@');
  if (partes.length !== 2) return limpo;
  const [usuario, dominio] = partes;
  if (usuario.length <= 2) {
    return `${usuario[0] || '*'}*@${dominio}`;
  }
  return `${usuario.slice(0, 2)}${'*'.repeat(Math.min(5, usuario.length - 2))}@${dominio}`;
}

function gerarSaltAleatoria(): Uint8Array {
  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  return salt;
}

function gerarCodigo6Digitos(): string {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  const numero = buf[0] % 1_000_000;
  return String(numero).padStart(6, '0');
}

async function derivarHashCodigo(codigo: string, salt: Uint8Array): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const codigoBytes = encoder.encode(codigo);
  const combinado = new Uint8Array(salt.length + codigoBytes.length);
  combinado.set(salt, 0);
  combinado.set(codigoBytes, salt.length);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', combinado.buffer);
  return new Uint8Array(digest);
}

async function derivarHashPin(
  senha: string,
  salt: Uint8Array,
  iterations = PBKDF2_ITERATIONS
): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(senha),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const saltCopy = new Uint8Array(salt.byteLength);
  saltCopy.set(salt);

  const derivedBits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltCopy.buffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return new Uint8Array(derivedBits);
}

export function obterConfigSenha(storageCustom?: StorageLike): ConfigSenhaAcesso | null {
  try {
    const raw = getStorage(storageCustom).getItem(STORAGE_KEY_PIN);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ConfigSenhaAcesso;
    if (
      !parsed ||
      parsed.version !== 1 ||
      typeof parsed.saltBase64 !== 'string' ||
      typeof parsed.hashBase64 !== 'string' ||
      typeof parsed.iterations !== 'number'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function isSenhaAtiva(storageCustom?: StorageLike): boolean {
  return obterConfigSenha(storageCustom) !== null;
}

export function obterBloqueioTemporarioRestanteSegundos(storageCustom?: StorageLike): number {
  try {
    const raw = getStorage(storageCustom).getItem(STORAGE_KEY_TENTATIVAS);
    if (!raw) return 0;
    const estado = JSON.parse(raw) as EstadoTentativas;
    const restanteMs = (estado?.bloqueadoAteMs || 0) - Date.now();
    return restanteMs > 0 ? Math.ceil(restanteMs / 1000) : 0;
  } catch {
    return 0;
  }
}

function registrarErroTentativa(storageCustom?: StorageLike): number {
  const storage = getStorage(storageCustom);
  let erros = 0;
  try {
    const raw = storage.getItem(STORAGE_KEY_TENTATIVAS);
    if (raw) {
      const estado = JSON.parse(raw) as EstadoTentativas;
      erros = typeof estado?.erros === 'number' ? estado.erros : 0;
    }
  } catch {}

  erros += 1;
  let bloqueadoAteMs = 0;
  if (erros >= MAX_TENTATIVAS_ANTES_PAUSA) {
    const fator = Math.min(4, erros - MAX_TENTATIVAS_ANTES_PAUSA + 1);
    bloqueadoAteMs = Date.now() + PAUSA_BASE_MS * fator;
  }

  storage.setItem(
    STORAGE_KEY_TENTATIVAS,
    JSON.stringify({ erros, bloqueadoAteMs } satisfies EstadoTentativas)
  );
  return bloqueadoAteMs > Date.now() ? Math.ceil((bloqueadoAteMs - Date.now()) / 1000) : 0;
}

function limparTentativas(storageCustom?: StorageLike): void {
  try {
    getStorage(storageCustom).removeItem(STORAGE_KEY_TENTATIVAS);
  } catch {}
}

export async function ativarSenha(
  senha: string,
  opcoes?: { biometriaAtiva?: boolean; emailRecuperacao?: string; storage?: StorageLike }
): Promise<ConfigSenhaAcesso> {
  if (!validarFormatoSenha(senha)) {
    throw new Error('A senha deve ter entre 4 e 6 números.');
  }

  const emailLimpo = opcoes?.emailRecuperacao?.trim().toLowerCase() || '';
  if (emailLimpo && !validarFormatoEmail(emailLimpo)) {
    throw new Error('Informe um e-mail de recuperação válido.');
  }

  const salt = gerarSaltAleatoria();
  const hash = await derivarHashPin(senha, salt, PBKDF2_ITERATIONS);

  const config: ConfigSenhaAcesso = {
    version: 1,
    saltBase64: bytesParaBase64(salt),
    hashBase64: bytesParaBase64(hash),
    iterations: PBKDF2_ITERATIONS,
    length: senha.length,
    biometriaAtiva: Boolean(opcoes?.biometriaAtiva),
    ...(emailLimpo ? { emailRecuperacao: emailLimpo } : {}),
  };

  getStorage(opcoes?.storage).setItem(STORAGE_KEY_PIN, JSON.stringify(config));
  limparTentativas(opcoes?.storage);
  return config;
}

export interface ResultadoVerificacaoSenha {
  valida: boolean;
  aguardarSegundos?: number;
  mensagem?: string;
}

export async function verificarSenha(
  senha: string,
  storageCustom?: StorageLike
): Promise<ResultadoVerificacaoSenha> {
  const config = obterConfigSenha(storageCustom);
  if (!config) {
    return { valida: true };
  }

  const segundosRestantes = obterBloqueioTemporarioRestanteSegundos(storageCustom);
  if (segundosRestantes > 0) {
    return {
      valida: false,
      aguardarSegundos: segundosRestantes,
      mensagem: `Muitas tentativas. Aguarde ${segundosRestantes}s para tentar novamente.`,
    };
  }

  if (!validarFormatoSenha(senha)) {
    const espera = registrarErroTentativa(storageCustom);
    return {
      valida: false,
      aguardarSegundos: espera || undefined,
      mensagem:
        espera > 0
          ? `Senha incorreta. Aguarde ${espera}s para tentar novamente.`
          : 'Senha incorreta. Tente novamente.',
    };
  }

  const salt = base64ParaBytes(config.saltBase64);
  const hashEsperado = base64ParaBytes(config.hashBase64);
  const hashInformado = await derivarHashPin(senha, salt, config.iterations);

  const ok = compararTempoConstante(hashInformado, hashEsperado);
  if (ok) {
    limparTentativas(storageCustom);
    return { valida: true };
  }

  const espera = registrarErroTentativa(storageCustom);
  return {
    valida: false,
    aguardarSegundos: espera || undefined,
    mensagem:
      espera > 0
        ? `Senha incorreta. Aguarde ${espera}s para tentar novamente.`
        : 'Senha incorreta. Tente novamente.',
  };
}

export async function trocarSenha(
  senhaAtual: string,
  novaSenha: string,
  storageCustom?: StorageLike
): Promise<void> {
  const configAtual = obterConfigSenha(storageCustom);
  if (!configAtual) {
    throw new Error('Nenhuma senha está ativa no momento.');
  }
  if (!validarFormatoSenha(novaSenha)) {
    throw new Error('A nova senha deve ter entre 4 e 6 números.');
  }

  const verificacao = await verificarSenha(senhaAtual, storageCustom);
  if (!verificacao.valida) {
    throw new Error(verificacao.mensagem || 'A senha atual está incorreta.');
  }

  await ativarSenha(novaSenha, {
    biometriaAtiva: configAtual.biometriaAtiva,
    emailRecuperacao: configAtual.emailRecuperacao,
    storage: storageCustom,
  });
}

export async function atualizarEmailRecuperacao(
  senhaAtual: string,
  novoEmail: string,
  storageCustom?: StorageLike
): Promise<ConfigSenhaAcesso> {
  const configAtual = obterConfigSenha(storageCustom);
  if (!configAtual) {
    throw new Error('Nenhuma senha está ativa no momento.');
  }

  const emailLimpo = novoEmail.trim().toLowerCase();
  if (!validarFormatoEmail(emailLimpo)) {
    throw new Error('Informe um e-mail de recuperação válido.');
  }

  const verificacao = await verificarSenha(senhaAtual, storageCustom);
  if (!verificacao.valida) {
    throw new Error(verificacao.mensagem || 'A senha atual está incorreta.');
  }

  const atualizado: ConfigSenhaAcesso = {
    ...configAtual,
    emailRecuperacao: emailLimpo,
  };
  getStorage(storageCustom).setItem(STORAGE_KEY_PIN, JSON.stringify(atualizado));
  return atualizado;
}

export async function desativarSenha(
  senhaAtual: string,
  storageCustom?: StorageLike
): Promise<void> {
  const configAtual = obterConfigSenha(storageCustom);
  if (!configAtual) return;

  const verificacao = await verificarSenha(senhaAtual, storageCustom);
  if (!verificacao.valida) {
    throw new Error(verificacao.mensagem || 'A senha atual está incorreta.');
  }

  const storage = getStorage(storageCustom);
  storage.removeItem(STORAGE_KEY_PIN);
  storage.removeItem(STORAGE_KEY_RECUPERACAO);
  limparTentativas(storageCustom);
}

// ==========================================
// RECUPERAÇÃO DE SENHA POR E-MAIL
// ==========================================

function obterEndpointRecuperacao(endpointOverride?: string): string {
  if (typeof endpointOverride === 'string') {
    return endpointOverride.trim();
  }
  try {
    const envVal = (import.meta as any)?.env?.VITE_RECOVERY_EMAIL_ENDPOINT;
    return typeof envVal === 'string' ? envVal.trim() : '';
  } catch {
    return '';
  }
}

export function isServicoEmailRecuperacaoConfigurado(endpointOverride?: string): boolean {
  return Boolean(obterEndpointRecuperacao(endpointOverride));
}

export type MotivoErroSolicitacaoCodigo =
  | 'sem_email'
  | 'nao_configurado'
  | 'falha_envio';

export interface ResultadoSolicitacaoCodigo {
  ok: boolean;
  motivo?: MotivoErroSolicitacaoCodigo;
  emailMascarado?: string;
  mensagem: string;
}

export async function solicitarCodigoRecuperacao(opcoes?: {
  storage?: StorageLike;
  endpoint?: string;
  fetchFn?: typeof fetch;
  agoraMs?: number;
}): Promise<ResultadoSolicitacaoCodigo> {
  const storage = getStorage(opcoes?.storage);
  const config = obterConfigSenha(storage);
  if (!config?.emailRecuperacao || !validarFormatoEmail(config.emailRecuperacao)) {
    return {
      ok: false,
      motivo: 'sem_email',
      mensagem:
        'Nenhum e-mail de recuperação foi cadastrado para esta senha. Seus dados continuam salvos.',
    };
  }

  const endpoint = obterEndpointRecuperacao(opcoes?.endpoint);
  if (!endpoint) {
    try {
      storage.removeItem(STORAGE_KEY_RECUPERACAO);
    } catch {}
    return {
      ok: false,
      motivo: 'nao_configurado',
      mensagem:
        'O envio de e-mail ainda não está configurado neste aplicativo. Peça ao responsável para configurar o serviço de e-mail de recuperação.',
    };
  }

  const fetchImpl = opcoes?.fetchFn || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      motivo: 'falha_envio',
      mensagem:
        'Não foi possível enviar o código agora. Verifique sua conexão e tente novamente.',
    };
  }

  const agoraMs = opcoes?.agoraMs ?? Date.now();
  const codigo = gerarCodigo6Digitos();
  const salt = gerarSaltAleatoria();
  const hash = await derivarHashCodigo(codigo, salt);

  const estado: EstadoCodigoRecuperacao = {
    saltBase64: bytesParaBase64(salt),
    hashBase64: bytesParaBase64(hash),
    expiraEmMs: agoraMs + CODIGO_RECUPERACAO_VALIDADE_MS,
    tentativas: 0,
  };

  try {
    const resp = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: config.emailRecuperacao,
        codigo,
        app: 'Em Dia',
        expiraEmMinutos: Math.round(CODIGO_RECUPERACAO_VALIDADE_MS / 60_000),
      }),
    });

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }

    storage.setItem(STORAGE_KEY_RECUPERACAO, JSON.stringify(estado));
    const emailMascarado = mascararEmail(config.emailRecuperacao);
    return {
      ok: true,
      emailMascarado,
      mensagem: `Enviamos um código de 6 números para ${emailMascarado}.`,
    };
  } catch {
    try {
      storage.removeItem(STORAGE_KEY_RECUPERACAO);
    } catch {}
    return {
      ok: false,
      motivo: 'falha_envio',
      mensagem:
        'Não foi possível enviar o código para o seu e-mail agora. Tente novamente mais tarde.',
    };
  }
}

export interface ResultadoRedefinicaoSenha {
  ok: boolean;
  mensagem: string;
}

export async function redefinirSenhaComCodigo(
  codigoDigitado: string,
  novaSenha: string,
  opcoes?: {
    storage?: StorageLike;
    agoraMs?: number;
  }
): Promise<ResultadoRedefinicaoSenha> {
  const storage = getStorage(opcoes?.storage);
  const config = obterConfigSenha(storage);
  if (!config) {
    return { ok: false, mensagem: 'Nenhuma senha está ativa no momento.' };
  }

  const codigoLimpo = codigoDigitado.replace(/\D/g, '');
  if (!/^\d{6}$/.test(codigoLimpo)) {
    return { ok: false, mensagem: 'Digite o código de 6 números enviado para o seu e-mail.' };
  }

  if (!validarFormatoSenha(novaSenha)) {
    return { ok: false, mensagem: 'A nova senha deve ter entre 4 e 6 números.' };
  }

  let estado: EstadoCodigoRecuperacao | null = null;
  try {
    const raw = storage.getItem(STORAGE_KEY_RECUPERACAO);
    if (raw) {
      estado = JSON.parse(raw) as EstadoCodigoRecuperacao;
    }
  } catch {
    estado = null;
  }

  if (
    !estado ||
    typeof estado.saltBase64 !== 'string' ||
    typeof estado.hashBase64 !== 'string' ||
    typeof estado.expiraEmMs !== 'number'
  ) {
    return {
      ok: false,
      mensagem: 'Peça um novo código de recuperação para continuar.',
    };
  }

  const agoraMs = opcoes?.agoraMs ?? Date.now();
  if (agoraMs > estado.expiraEmMs) {
    storage.removeItem(STORAGE_KEY_RECUPERACAO);
    return {
      ok: false,
      mensagem: 'Este código venceu. Peça um novo código para continuar.',
    };
  }

  const tentativasAtuais = typeof estado.tentativas === 'number' ? estado.tentativas : 0;
  if (tentativasAtuais >= MAX_TENTATIVAS_CODIGO) {
    storage.removeItem(STORAGE_KEY_RECUPERACAO);
    return {
      ok: false,
      mensagem: 'Muitas tentativas incorretas. Peça um novo código.',
    };
  }

  const salt = base64ParaBytes(estado.saltBase64);
  const hashEsperado = base64ParaBytes(estado.hashBase64);
  const hashInformado = await derivarHashCodigo(codigoLimpo, salt);

  if (!compararTempoConstante(hashInformado, hashEsperado)) {
    const proximas = tentativasAtuais + 1;
    if (proximas >= MAX_TENTATIVAS_CODIGO) {
      storage.removeItem(STORAGE_KEY_RECUPERACAO);
      return {
        ok: false,
        mensagem: 'Muitas tentativas incorretas. Peça um novo código.',
      };
    }
    storage.setItem(
      STORAGE_KEY_RECUPERACAO,
      JSON.stringify({ ...estado, tentativas: proximas } satisfies EstadoCodigoRecuperacao)
    );
    return {
      ok: false,
      mensagem: 'Código incorreto. Nenhum dado foi alterado.',
    };
  }

  await ativarSenha(novaSenha, {
    biometriaAtiva: config.biometriaAtiva,
    emailRecuperacao: config.emailRecuperacao,
    storage,
  });
  storage.removeItem(STORAGE_KEY_RECUPERACAO);
  limparTentativas(storage);

  return {
    ok: true,
    mensagem: 'Senha redefinida com sucesso.',
  };
}

export function definirBiometriaAtiva(
  ativa: boolean,
  storageCustom?: StorageLike
): boolean {
  const config = obterConfigSenha(storageCustom);
  if (!config) return false;
  const atualizado: ConfigSenhaAcesso = {
    ...config,
    biometriaAtiva: ativa,
  };
  getStorage(storageCustom).setItem(STORAGE_KEY_PIN, JSON.stringify(atualizado));
  return true;
}

// ==========================================
// SUPORTE OPCIONAL A BIOMETRIA VIA CAPACITOR
// ==========================================

function obterPluginBiometria(): any | null {
  try {
    if (!Capacitor.isNativePlatform()) return null;
    const plugins = (Capacitor as any)?.Plugins;
    if (!plugins) return null;
    if (Capacitor.isPluginAvailable('NativeBiometric') && plugins.NativeBiometric) {
      return plugins.NativeBiometric;
    }
    if (Capacitor.isPluginAvailable('BiometricAuth') && plugins.BiometricAuth) {
      return plugins.BiometricAuth;
    }
    return null;
  } catch {
    return null;
  }
}

export async function verificarBiometriaDisponivel(): Promise<boolean> {
  const plugin = obterPluginBiometria();
  if (!plugin) return false;
  try {
    if (typeof plugin.isAvailable === 'function') {
      const res = await plugin.isAvailable();
      return Boolean(res?.isAvailable ?? res?.available ?? res);
    }
    if (typeof plugin.checkBiometry === 'function') {
      const res = await plugin.checkBiometry();
      return Boolean(res?.isAvailable ?? res?.available);
    }
    return false;
  } catch {
    return false;
  }
}

export async function autenticarComBiometria(): Promise<boolean> {
  const plugin = obterPluginBiometria();
  if (!plugin) return false;
  try {
    if (typeof plugin.verifyIdentity === 'function') {
      await plugin.verifyIdentity({
        reason: 'Desbloquear o aplicativo Em Dia',
        title: 'Desbloquear Em Dia',
        subtitle: 'Use sua digital ou reconhecimento facial',
      });
      return true;
    }
    if (typeof plugin.authenticate === 'function') {
      await plugin.authenticate({
        reason: 'Desbloquear o aplicativo Em Dia',
        cancelTitle: 'Usar senha',
      });
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
