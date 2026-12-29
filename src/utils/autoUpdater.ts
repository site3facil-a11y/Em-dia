import { ReleaseInfo } from '../components/ModalAtualizacao';
import { compararVersoes } from './versao';

export const INTERVALO_CHECAGEM_AUTO_MS = 24 * 60 * 60 * 1000; // 24 horas
export const INTERVALO_ADIAR_LEMBRETE_MS = 24 * 60 * 60 * 1000; // 24 horas
export const TIMEOUT_FETCH_MS = 4000; // 4 segundos
export const URL_VERSION_JSON = 'https://site3facil-a11y.github.io/Em-dia/version.json';

export interface ResultadoChecagemAtualizacao {
  temAtualizacao: boolean;
  versao: string;
  exigeNovoApk: boolean;
  release: ReleaseInfo;
  tamanhoFormatado?: string;
  isDadosMoveis: boolean;
}

export function formatarTamanhoBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Detecta se a conexão atual é via rede móvel (celular) sem plugins adicionais,
 * inspecionando navigator.connection caso disponível no WebView/navegador.
 */
export function isConexaoDadosMoveis(customConn?: any): boolean {
  try {
    const conn =
      customConn !== undefined
        ? customConn
        : typeof navigator !== 'undefined'
        ? (navigator as any).connection
        : null;
    if (!conn) return false;
    return (
      conn.type === 'cellular' ||
      conn.type === 'mobile' ||
      conn.effectiveType === '2g' ||
      conn.effectiveType === '3g' ||
      conn.effectiveType === '4g' ||
      conn.saveData === true
    );
  } catch {
    return false;
  }
}

export interface StorageSimples {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Adia o aviso de atualização para uma versão específica por 24 horas.
 */
export function adiarAvisoAtualizacao(
  versao: string,
  storage?: StorageSimples,
  agora = Date.now()
): void {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return;
  const expiraEm = agora + INTERVALO_ADIAR_LEMBRETE_MS;
  store.setItem(`depois_atualizacao_${versao}`, String(expiraEm));
}

/**
 * Verifica se a versão foi adiada pelo usuário ("Depois") e ainda está dentro das 24 horas.
 */
export function foiAdiadoRecentemente(
  versao: string,
  storage?: StorageSimples,
  agora = Date.now()
): boolean {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return false;
  const adiarTimestamp = parseInt(store.getItem(`depois_atualizacao_${versao}`) || '0', 10);
  return agora < adiarTimestamp;
}

/**
 * Remove a trava de 24 horas para permitir uma nova checagem imediata.
 */
export function limparIntervaloChecagem(storage?: StorageSimples): void {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return;
  try {
    store.setItem('ultima_checagem_atualizacao_auto', '0');
  } catch {}
}

export const STORAGE_KEY_VERSAO_CONFIRMADA = 'em_dia_versao_recem_atualizada';

/**
 * Registra a versão que acabou de ser aplicada para exibir uma confirmação discreta
 * quando o aplicativo abrir já na versão nova.
 */
export function registrarAtualizacaoAplicada(
  novaVersao: string,
  storage?: StorageSimples
): void {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store || !novaVersao) return;
  try {
    store.setItem(STORAGE_KEY_VERSAO_CONFIRMADA, String(novaVersao).replace(/^v/i, ''));
  } catch {}
}

/**
 * Verifica se o aplicativo acabou de abrir em uma versão nova (por atualização aplicada
 * ou versão instalada superior à anterior) e consome a flag para exibir uma única vez.
 */
export function consumirConfirmacaoAtualizacao(
  versaoAtual: string,
  storage?: StorageSimples
): string | null {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store || !versaoAtual) return null;

  const versaoLimpa = String(versaoAtual).replace(/^v/i, '');
  try {
    const marcada = store.getItem(STORAGE_KEY_VERSAO_CONFIRMADA);
    const anterior = store.getItem('versao_instalada_anterior');

    const bateuMarcada = Boolean(marcada && compararVersoes(versaoLimpa, marcada) >= 0 && compararVersoes(marcada, versaoLimpa) === 0);
    const subiuVersao = Boolean(anterior && compararVersoes(versaoLimpa, anterior) > 0);

    if (bateuMarcada || subiuVersao) {
      store.setItem('versao_instalada_anterior', versaoLimpa);
      store.setItem('ultima_checagem_atualizacao_auto', '0');
      store.setItem(STORAGE_KEY_VERSAO_CONFIRMADA, '');
      return versaoLimpa;
    }

    if (!anterior) {
      store.setItem('versao_instalada_anterior', versaoLimpa);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Gera um resumo curto (1 a 2 linhas) das notas da versão para o aviso dentro do app.
 */
export function resumirNotasVersao(notes?: string, maxLen = 120): string {
  if (!notes) return '';
  const limpo = notes
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.replace(/^[-*•#\s]+/, '').trim())
    .filter(Boolean)
    .join(' • ');
  if (limpo.length <= maxLen) return limpo;
  return limpo.slice(0, maxLen - 1).trimEnd() + '…';
}

export interface ChecarAtualizacaoParams {
  versaoAtual?: string;
  nativeBuildAtual?: number;
  ignorarIntervalo?: boolean;
  fetchFn?: typeof fetch;
  storage?: StorageSimples;
  online?: boolean;
  customConn?: any;
  agora?: number;
}

/**
 * Executa a checagem automática de atualização:
 * 1. Não-bloqueante (executa em background).
 * 2. Sem internet (navigator.onLine === false), pula na hora sem erro.
 * 3. Se online, faz fetch com AbortController de 4s. Erro/timeout é ignorado silenciosamente.
 * 4. Respeita intervalo de 24h (salva hora em localStorage).
 * 5. Se a última tentativa de atualização falhou (init_falhas > 0 ou versao_falha), não exibe para essa mesma versão.
 * 6. Se o nativeBuild for maior, sinaliza exigeNovoApk = true (sem oferecer download).
 */
export async function checarAtualizacaoAuto(
  params: ChecarAtualizacaoParams = {}
): Promise<ResultadoChecagemAtualizacao | null> {
  const {
    versaoAtual = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '10.0.43',
    nativeBuildAtual = typeof __NATIVE_BUILD__ === 'number' ? __NATIVE_BUILD__ : 3,
    ignorarIntervalo = false,
    fetchFn = typeof fetch !== 'undefined' ? fetch : undefined,
    storage = typeof localStorage !== 'undefined' ? localStorage : undefined,
    online = typeof navigator !== 'undefined' ? navigator.onLine : true,
    customConn,
    agora = Date.now(),
  } = params;

  // 1. Sem internet, siga direto sem erro nem mensagem
  if (online === false) {
    return null;
  }

  if (!fetchFn || !storage) {
    return null;
  }

  // 2. Frequência: só consulta novamente após 24 horas (reseta se a versão instalada mudou desde a última checagem)
  const versaoAnterior = storage.getItem('versao_instalada_anterior');
  const versaoUltimaChecagem = storage.getItem('versao_ultima_checagem_auto');
  const mudouVersaoInstalada =
    (versaoAnterior && versaoAnterior !== versaoAtual) ||
    (versaoUltimaChecagem && versaoUltimaChecagem !== versaoAtual);

  if (mudouVersaoInstalada) {
    storage.setItem('versao_instalada_anterior', versaoAtual);
    storage.setItem('ultima_checagem_atualizacao_auto', '0');
  } else if (!versaoAnterior) {
    storage.setItem('versao_instalada_anterior', versaoAtual);
  }

  if (!ignorarIntervalo) {
    const rawUltima = storage.getItem('ultima_checagem_atualizacao_auto');
    const ultimaChecagem = rawUltima ? Number(rawUltima) : 0;
    const ultimaValida =
      Number.isFinite(ultimaChecagem) && ultimaChecagem > 0 && ultimaChecagem <= agora;
    if (ultimaValida && agora - ultimaChecagem < INTERVALO_CHECAGEM_AUTO_MS) {
      return null;
    }
  }

  // 4. Fetch com AbortController de 4 segundos
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timeoutId: any = null;
  if (controller) {
    timeoutId = setTimeout(() => {
      try {
        controller.abort();
      } catch {}
    }, TIMEOUT_FETCH_MS);
  }

  try {
    const url = `${URL_VERSION_JSON}?t=${agora}`;
    const res = await fetchFn(url, {
      signal: controller ? controller.signal : undefined,
      cache: 'no-store',
    });
    if (timeoutId) clearTimeout(timeoutId);

    if (!res || !res.ok) {
      console.warn('Checagem automática de atualização: servidor retornou status não-ok');
      return null;
    }

    const data = await res.json();
    if (!data || !data.version) {
      console.warn('Checagem automática de atualização: payload inválido');
      return null;
    }

    // Grava timestamp e versão da última checagem bem-sucedida
    storage.setItem('ultima_checagem_atualizacao_auto', String(agora));
    storage.setItem('versao_ultima_checagem_auto', versaoAtual);

    const novaVersao = String(data.version);
    const comparacao = compararVersoes(novaVersao, versaoAtual);
    if (comparacao <= 0) {
      return null; // Não há versão superior
    }

    // Se a última tentativa de atualização falhou para esta mesma versão (init_falhas > 0 ou versão marcada como falha),
    // não exibe o aviso na abertura para essa mesma versão (Item 6)
    const initFalhas = parseInt(storage.getItem('init_falhas') || '0', 10);
    const versaoFalha = storage.getItem('versao_atualizacao_falha') || storage.getItem('versao_falha');
    const versaoEmAtualizacao = storage.getItem('versao_em_atualizacao');
    const falhaRegistrada = initFalhas > 0 || storage.getItem('ultima_atualizacao_falhou') === 'true';

    if (!ignorarIntervalo) {
      if (versaoFalha === novaVersao) {
        return null;
      }
      if (falhaRegistrada && versaoEmAtualizacao === novaVersao) {
        return null;
      }
    }

    // Se o usuário selecionou 'Depois' para esta versão nas últimas 24h, respeita o adiamento
    if (!ignorarIntervalo && foiAdiadoRecentemente(novaVersao, storage, agora)) {
      return null;
    }

    const releaseNativeBuild = typeof data.nativeBuild === 'number' ? data.nativeBuild : undefined;
    const exigeNovoApk = typeof releaseNativeBuild === 'number' && releaseNativeBuild > nativeBuildAtual;

    const dadosMoveis = isConexaoDadosMoveis(customConn);
    const tamanhoFormatado =
      typeof data.size === 'number' && data.size > 0 ? formatarTamanhoBytes(data.size) : undefined;

    const release: ReleaseInfo = {
      version: novaVersao,
      url: String(data.url || ''),
      checksum: data.checksum ? String(data.checksum) : undefined,
      size: typeof data.size === 'number' ? data.size : undefined,
      notes: data.notes ? String(data.notes) : undefined,
      nativeBuild: releaseNativeBuild,
      nomeArquivo: (data.url ? String(data.url) : '').split('/').pop()?.split('?')[0] || 'dist.zip',
      tag_name: novaVersao,
      name: `Versão ${novaVersao}`,
      body: data.notes,
    };

    return {
      temAtualizacao: true,
      versao: novaVersao,
      exigeNovoApk,
      release,
      tamanhoFormatado,
      isDadosMoveis: dadosMoveis,
    };
  } catch (err: any) {
    if (timeoutId) clearTimeout(timeoutId);
    console.warn('Checagem automática de atualização ignorada silenciosamente:', err?.message || err);
    return null;
  }
}
