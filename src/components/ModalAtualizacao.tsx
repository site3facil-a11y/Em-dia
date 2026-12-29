import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Sparkles,
  Download,
  AlertCircle,
  RefreshCw,
  ExternalLink,
  Copy,
  Check,
  FileArchive,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import { salvarCopiaSegurancaSilenciosa } from '../utils/copiaAutomatica';
import { registrarAtualizacaoAplicada } from '../utils/autoUpdater';
import { ModalBase } from './ModalBase';

export interface ReleaseInfo {
  version: string;
  url: string;
  checksum?: string;
  size?: number;
  notes?: string;
  nomeArquivo?: string;
  nativeBuild?: number;
  // Campos legados para compatibilidade com a API de Releases do GitHub
  tag_name?: string;
  name?: string;
  body?: string;
  assets?: Array<{
    name: string;
    browser_download_url: string;
    size?: number;
  }>;
}

interface DiagnosticoErro {
  urlUsada: string;
  mensagem: string;
  erroCompletoJson: string;
  eventoDownloadFailed?: string;
  versaoApp: string;
  versaoPlugin: string;
  statusHead?: string;
}

interface ModalAtualizacaoProps {
  aberto: boolean;
  onFechar: () => void;
  onAdiar?: () => void;
  iniciarAutomaticamente?: boolean;
  release: ReleaseInfo | null;
  versaoAtual: string;
}

const VERSAO_PLUGIN_UPDATER = '8.52.1';
const MAX_TENTATIVAS_AUTOMATICAS = 2; // Até 2 tentativas automáticas adicionais (3 no total)

function formatarTamanhoBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return 'Tamanho desconhecido';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export type EtapaAtualizacao = 'pronto_download' | 'baixando' | 'aplicando' | 'concluido';

export function deveBloquearNavegacaoAtualizacao(
  etapa: EtapaAtualizacao,
  aplicandoAtualizacao = false
): boolean {
  if (aplicandoAtualizacao) return false;
  return etapa === 'baixando';
}

export const ModalAtualizacao: React.FC<ModalAtualizacaoProps> = ({
  aberto,
  onFechar,
  onAdiar,
  iniciarAutomaticamente = false,
  release,
  versaoAtual,
}) => {
  const appNativeBuild = typeof __NATIVE_BUILD__ === 'number' ? __NATIVE_BUILD__ : 3;
  const releaseNativeBuild = typeof release?.nativeBuild === 'number' ? release.nativeBuild : undefined;
  const exigeNovoApk = Boolean(releaseNativeBuild && releaseNativeBuild > appNativeBuild);

  const [etapa, setEtapa] = useState<EtapaAtualizacao>('pronto_download');
  const [bundleBaixado, setBundleBaixado] = useState<any | null>(null);
  const [progresso, setProgresso] = useState<number>(0);
  const [statusTexto, setStatusTexto] = useState<string>('');
  const [erro, setErro] = useState<string | null>(null);
  const [diagnostico, setDiagnostico] = useState<DiagnosticoErro | null>(null);
  const [mostrarDetalhesTecnicos, setMostrarDetalhesTecnicos] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [avisoNaoNativo, setAvisoNaoNativo] = useState(false);
  const [avisoFechamento, setAvisoFechamento] = useState(false);
  const autoStartDisparadoRef = useRef(false);
  const permitirNavegacaoAtualizacaoRef = useRef(false);
  const beforeUnloadListenerRef = useRef<((e: BeforeUnloadEvent) => void) | null>(null);

  const novaVersao = release?.version || release?.tag_name || '';
  const versaoExibida = novaVersao ? (novaVersao.startsWith('v') ? novaVersao : `v${novaVersao}`) : '';
  const versaoAtualExibida = versaoAtual.startsWith('v') ? versaoAtual : `v${versaoAtual}`;

  const downloadUrl =
    release?.url ||
    release?.assets?.find((a) => a.name?.toLowerCase() === 'dist.zip')?.browser_download_url ||
    '';

  const tamanhoBytes =
    release?.size ??
    release?.assets?.find((a) => a.name?.toLowerCase() === 'dist.zip')?.size;
  const tamanhoFormatado = tamanhoBytes ? formatarTamanhoBytes(tamanhoBytes) : null;

  const nomeArquivo =
    release?.nomeArquivo ||
    (downloadUrl ? downloadUrl.split('/').pop()?.split('?')[0] : 'dist.zip');

  const notasVersao = release?.notes || release?.body || '';

  const emAndamento = etapa === 'baixando' || etapa === 'aplicando';
  const atualizando = emAndamento || etapa === 'concluido';

  const removerBloqueioNavegacao = useCallback(() => {
    if (typeof window === 'undefined' || !beforeUnloadListenerRef.current) return;
    window.removeEventListener('beforeunload', beforeUnloadListenerRef.current);
    beforeUnloadListenerRef.current = null;
  }, []);

  // Impede fechar a aba/janela apenas durante o download; libera antes de aplicar/reiniciar
  useEffect(() => {
    if (!emAndamento) {
      setAvisoFechamento(false);
    }
    if (!deveBloquearNavegacaoAtualizacao(etapa, permitirNavegacaoAtualizacaoRef.current)) {
      removerBloqueioNavegacao();
      return;
    }
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (permitirNavegacaoAtualizacaoRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    beforeUnloadListenerRef.current = handleBeforeUnload;
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      if (beforeUnloadListenerRef.current === handleBeforeUnload) {
        beforeUnloadListenerRef.current = null;
      }
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [emAndamento, etapa, removerBloqueioNavegacao]);

  // Reinicia trava de início automático ao fechar o modal
  useEffect(() => {
    if (!aberto) {
      autoStartDisparadoRef.current = false;
      permitirNavegacaoAtualizacaoRef.current = false;
      removerBloqueioNavegacao();
      setAvisoFechamento(false);
      setMostrarDetalhesTecnicos(false);
    }
  }, [aberto, removerBloqueioNavegacao]);

  const aplicarBundle = useCallback(
    async (bundle: any) => {
      // Libera navegação imediatamente antes do reload nativo/web da atualização
      permitirNavegacaoAtualizacaoRef.current = true;
      removerBloqueioNavegacao();
      setEtapa('aplicando');
      setProgresso(98);
      setStatusTexto('Instalando atualização...');
      registrarAtualizacaoAplicada(novaVersao);
      await CapacitorUpdater.set(bundle);
      setEtapa('concluido');
      setProgresso(100);
      setStatusTexto('Atualização concluída! Reiniciando...');
      // No ambiente nativo, CapacitorUpdater.set já recarrega a WebView automaticamente.
      // Mantemos o reload como fallback para navegadores/web.
      setTimeout(() => {
        if (!Capacitor.isNativePlatform()) {
          window.location.reload();
        }
      }, 700);
    },
    [novaVersao, removerBloqueioNavegacao]
  );

  const handleAtualizarAgora = useCallback(async () => {
    permitirNavegacaoAtualizacaoRef.current = false;
    setErro(null);
    setDiagnostico(null);
    setAvisoNaoNativo(false);
    setAvisoFechamento(false);
    setMostrarDetalhesTecnicos(false);

    if (exigeNovoApk) {
      return;
    }

    // Se já baixou anteriormente nesta sessão e apenas falhou ao aplicar, tenta aplicar direto
    if (bundleBaixado) {
      try {
        await aplicarBundle(bundleBaixado);
        return;
      } catch (err: any) {
        console.error('Erro ao instalar atualização:', err);
        permitirNavegacaoAtualizacaoRef.current = false;
        setEtapa('pronto_download');
        setErro('Não foi possível concluir a instalação. Seus dados continuam salvos com segurança.');
        setDiagnostico({
          urlUsada: downloadUrl,
          mensagem: err?.message || String(err),
          erroCompletoJson: (() => {
            try {
              return JSON.stringify(err, Object.getOwnPropertyNames(err), 2);
            } catch {
              return String(err);
            }
          })(),
          versaoApp: versaoAtual,
          versaoPlugin: VERSAO_PLUGIN_UPDATER,
          statusHead: 'Falha ao aplicar pacote já baixado',
        });
        return;
      }
    }

    // Se Capacitor.isNativePlatform() for falso, aviso específico
    if (!Capacitor.isNativePlatform()) {
      setAvisoNaoNativo(true);
      return;
    }

    // Se não houver URL de download válida
    if (!downloadUrl) {
      const msg = 'A versão publicada não tem arquivo para download.';
      setErro(msg);
      setDiagnostico({
        urlUsada: 'Nenhuma URL de download encontrada',
        mensagem: msg,
        erroCompletoJson: JSON.stringify({ erro: msg }),
        versaoApp: versaoAtual,
        versaoPlugin: VERSAO_PLUGIN_UPDATER,
        statusHead: 'Não realizado (URL ausente)',
      });
      return;
    }

    let statusHead = 'Não realizado';
    let ultimoEventoDownloadFailed: any = null;
    let urlUsadaEfetiva = downloadUrl;

    // Normalização inteligente de URL:
    // No Android, links do GitHub Releases (github.com/.../releases/download/...)
    // retornam HTTP 302 que falham no plugin OkHttp nativo. O GitHub Pages oferece
    // o arquivo dist-X.Y.Z.zip direto sem redirecionamento.
    const versaoLimpa = novaVersao.replace(/^v/, '');
    const urlPagesVersao = `https://site3facil-a11y.github.io/Em-dia/dist-${versaoLimpa}.zip`;
    const urlPagesFixa = 'https://site3facil-a11y.github.io/Em-dia/dist.zip';

    // Lista ordenada de URLs candidatas para download
    const urlsCandidatas: string[] = [];
    if (downloadUrl.startsWith('https://site3facil-a11y.github.io/')) {
      urlsCandidatas.push(downloadUrl);
      if (downloadUrl !== urlPagesFixa) urlsCandidatas.push(urlPagesFixa);
    } else {
      // Se a URL veio do GitHub Releases, priorizamos o Pages direto para evitar o erro 302
      urlsCandidatas.push(urlPagesVersao);
      urlsCandidatas.push(urlPagesFixa);
      urlsCandidatas.push(downloadUrl);
    }

    try {
      setEtapa('baixando');
      setStatusTexto('Protegendo seus dados...');
      setProgresso(8);

      // 1. Backup da atualização silencioso: grava em Directory.Data sem folha de compartilhamento
      try {
        await salvarCopiaSegurancaSilenciosa();
      } catch (backupErr) {
        console.warn('Aviso na cópia de segurança silenciosa pré-atualização:', backupErr);
      }
      setProgresso(18);

      // 2. Teste HEAD com fetch: apenas informativo, sem bloquear
      setStatusTexto('Conectando ao servidor...');
      try {
        const headRes = await fetch(urlsCandidatas[0], { method: 'HEAD' });
        statusHead = `HTTP ${headRes.status} ${headRes.statusText || 'OK'}`.trim();
      } catch (headErr: any) {
        statusHead = `Erro (${headErr?.message || 'Informativo'})`;
        console.info('Teste HEAD informativo:', headErr);
      }

      // 3. Download com até 2 tentativas automáticas com 2 segundos de intervalo
      let sucesso = false;
      let ultimoErro: any = null;
      let finalBundle: any = null;

      for (let tentativa = 0; tentativa <= MAX_TENTATIVAS_AUTOMATICAS; tentativa++) {
        let downloadListenerHandle: any = null;
        let completeListenerHandle: any = null;
        let failedListenerHandle: any = null;

        // Seleciona a URL candidata para a tentativa
        const urlParaTentativa = urlsCandidatas[tentativa % urlsCandidatas.length];
        urlUsadaEfetiva = urlParaTentativa;

        try {
          if (tentativa === 0) {
            setStatusTexto('Baixando atualização...');
          } else {
            setStatusTexto(`Tentativa ${tentativa + 1} de ${MAX_TENTATIVAS_AUTOMATICAS + 1}: baixando...`);
          }
          setProgresso(30);

          let downloadCompleteFired = false;
          let bundleDoCompleteEvent: any = null;
          let resolverComplete: ((b: any) => void) | null = null;
          const promessaComplete = new Promise<any>((resolve) => {
            resolverComplete = resolve;
          });

          // Listener de progresso percentual
          try {
            downloadListenerHandle = await CapacitorUpdater.addListener('download', (state: any) => {
              if (typeof state?.percent === 'number') {
                setProgresso(Math.max(30, Math.min(94, Math.round(state.percent))));
              }
            });
          } catch (listenerErr) {
            console.warn('Listener download não disponível:', listenerErr);
          }

          // Listener de downloadFailed para capturar diagnósticos nativos
          try {
            failedListenerHandle = await CapacitorUpdater.addListener('downloadFailed', (state: any) => {
              ultimoEventoDownloadFailed = state;
            });
          } catch (failedListenerErr) {
            console.warn('Listener downloadFailed não disponível:', failedListenerErr);
          }

          // Listener de downloadComplete - só chama set() depois deste evento
          try {
            completeListenerHandle = await CapacitorUpdater.addListener('downloadComplete', (state: any) => {
              downloadCompleteFired = true;
              bundleDoCompleteEvent = state?.bundle;
              if (resolverComplete) {
                resolverComplete(state?.bundle);
              }
            });
          } catch (completeListenerErr) {
            console.warn('Listener downloadComplete não disponível:', completeListenerErr);
          }

          // Obter ou calcular checksum SHA-256 (obrigatório pelo plugin @capgo/capacitor-updater v8)
          let checksumResolvido = release?.checksum?.trim();
          if (!checksumResolvido) {
            try {
              const resSha = await fetch(`${urlParaTentativa}.sha256`);
              if (resSha.ok) {
                const txt = await resSha.text();
                const hash = txt.trim().split(/\s+/)[0];
                if (hash && hash.length === 64) checksumResolvido = hash;
              }
            } catch {}
          }
          if (!checksumResolvido && urlParaTentativa.includes('github.io')) {
            try {
              const resZip = await fetch(urlParaTentativa);
              if (resZip.ok) {
                const buf = await resZip.arrayBuffer();
                const hashBuf = await crypto.subtle.digest('SHA-256', buf);
                const hashArray = Array.from(new Uint8Array(hashBuf));
                checksumResolvido = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
              }
            } catch {}
          }

          const bundleDoDownload = await CapacitorUpdater.download({
            url: urlParaTentativa,
            version: novaVersao,
            ...(checksumResolvido ? { checksum: checksumResolvido } : {}),
          });

          if (!downloadCompleteFired) {
            setStatusTexto('Preparando instalação...');
            const bundleEvento = await Promise.race([
              promessaComplete,
              new Promise<any>((resolve) => setTimeout(() => resolve(null), 3000)),
            ]);
            if (bundleEvento) {
              bundleDoCompleteEvent = bundleEvento;
            }
          }

          if (downloadListenerHandle?.remove) await downloadListenerHandle.remove().catch(() => {});
          if (completeListenerHandle?.remove) await completeListenerHandle.remove().catch(() => {});
          if (failedListenerHandle?.remove) await failedListenerHandle.remove().catch(() => {});

          finalBundle = bundleDoCompleteEvent || bundleDoDownload;
          sucesso = true;
          break;
        } catch (downloadErr: any) {
          ultimoErro = downloadErr;
          console.error(`Erro no download (tentativa ${tentativa + 1}):`, downloadErr);

          if (downloadListenerHandle?.remove) await downloadListenerHandle.remove().catch(() => {});
          if (completeListenerHandle?.remove) await completeListenerHandle.remove().catch(() => {});
          if (failedListenerHandle?.remove) await failedListenerHandle.remove().catch(() => {});

          if (tentativa < MAX_TENTATIVAS_AUTOMATICAS) {
            const proxima = tentativa + 2;
            setStatusTexto(`Oscilação na rede. Tentando novamente (${proxima}/${MAX_TENTATIVAS_AUTOMATICAS + 1})...`);
            await new Promise((resolve) => setTimeout(resolve, 2000));
          }
        }
      }

      if (!sucesso) {
        throw ultimoErro;
      }

      // Guarda o bundle baixado e já instala em seguida em um único toque ("Atualizar agora")
      setBundleBaixado(finalBundle);
      await aplicarBundle(finalBundle);
    } catch (err: any) {
      console.error('Erro durante atualização:', err);
      permitirNavegacaoAtualizacaoRef.current = false;
      setEtapa('pronto_download');
      setProgresso(0);

      const msgTecnica = err?.message || 'Erro desconhecido ao baixar o pacote.';
      setErro('Não foi possível baixar a atualização. Seus dados continuam salvos com segurança.');

      let erroCompletoJson = '';
      try {
        erroCompletoJson = JSON.stringify(err, Object.getOwnPropertyNames(err), 2);
      } catch {
        erroCompletoJson = String(err);
      }

      let eventoFailedJson = '';
      if (ultimoEventoDownloadFailed) {
        try {
          eventoFailedJson = JSON.stringify(
            ultimoEventoDownloadFailed,
            Object.getOwnPropertyNames(ultimoEventoDownloadFailed),
            2
          );
        } catch {
          eventoFailedJson = String(ultimoEventoDownloadFailed);
        }
      }

      setDiagnostico({
        urlUsada: urlUsadaEfetiva || downloadUrl,
        mensagem: msgTecnica,
        erroCompletoJson,
        eventoDownloadFailed: eventoFailedJson || undefined,
        versaoApp: versaoAtual,
        versaoPlugin: VERSAO_PLUGIN_UPDATER,
        statusHead,
      });
    }
  }, [aplicarBundle, bundleBaixado, downloadUrl, exigeNovoApk, novaVersao, release?.checksum, versaoAtual]);

  // Se aberto a partir do botão "Atualizar agora" do aviso inicial, começa automaticamente
  useEffect(() => {
    if (
      aberto &&
      iniciarAutomaticamente &&
      release &&
      !exigeNovoApk &&
      downloadUrl &&
      etapa === 'pronto_download' &&
      !erro &&
      !avisoNaoNativo &&
      !autoStartDisparadoRef.current
    ) {
      autoStartDisparadoRef.current = true;
      handleAtualizarAgora();
    }
  }, [
    aberto,
    iniciarAutomaticamente,
    release,
    exigeNovoApk,
    downloadUrl,
    etapa,
    erro,
    avisoNaoNativo,
    handleAtualizarAgora,
  ]);

  if (!aberto || !release) return null;

  const handleTentarFechar = () => {
    if (emAndamento) {
      setAvisoFechamento(true);
      return;
    }
    onFechar();
  };

  const handleDepois = () => {
    if (emAndamento) {
      setAvisoFechamento(true);
      return;
    }
    if (onAdiar) {
      onAdiar();
    } else {
      onFechar();
    }
  };

  const handleCopiarDiagnostico = async () => {
    if (!diagnostico) return;
    const linhas = [
      `URL: ${diagnostico.urlUsada}`,
      `Erro: ${diagnostico.mensagem}`,
      `Erro do Plugin (JSON): ${diagnostico.erroCompletoJson}`,
      diagnostico.eventoDownloadFailed ? `Evento downloadFailed: ${diagnostico.eventoDownloadFailed}` : '',
      `Versão do App: ${versaoAtualExibida}`,
      `Versão do Plugin @capgo/capacitor-updater: v${diagnostico.versaoPlugin}`,
      `Teste de acesso (informativo): ${diagnostico.statusHead || 'N/A'}`,
    ].filter(Boolean);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(linhas.join('\n'));
        setCopiado(true);
        setTimeout(() => setCopiado(false), 2000);
      }
    } catch (err) {
      console.warn('Falha ao copiar diagnóstico:', err);
    }
  };

  const handleAbrirNoNavegador = () => {
    if (!downloadUrl) return;
    try {
      window.open(downloadUrl, '_blank', 'noopener,noreferrer');
    } catch {
      window.location.href = downloadUrl;
    }
  };

  return (
    <ModalBase
      aberto={aberto}
      onFechar={handleTentarFechar}
      icone={<Sparkles className="w-5 h-5 text-blue-600 dark:text-blue-400" />}
      titulo="Atualização disponível"
      subtitulo={`${versaoAtualExibida} ➔ ${versaoExibida}`}
      tamanhoMaximo="max-w-md"
      rodape={
        exigeNovoApk ? (
          <div className="flex flex-col-reverse min-[361px]:flex-row gap-3 w-full">
            <button
              type="button"
              onClick={handleDepois}
              className="flex-1 min-h-[48px] px-4 py-2.5 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center justify-center cursor-pointer select-none"
            >
              Depois
            </button>
            <button
              type="button"
              onClick={handleAbrirNoNavegador}
              disabled={!downloadUrl}
              className="flex-1 min-h-[48px] px-4 py-2.5 rounded-2xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold text-xs shadow-md active:scale-95 transition-all flex items-center justify-center gap-2 cursor-pointer select-none"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Baixar nova versão</span>
            </button>
          </div>
        ) : etapa === 'baixando' ? (
          <div className="w-full text-center py-2 text-xs font-bold text-blue-600 dark:text-blue-400">
            {statusTexto || 'Baixando atualização...'} ({progresso}%)
          </div>
        ) : etapa === 'aplicando' ? (
          <div className="w-full text-center py-2 text-xs font-bold text-emerald-600 dark:text-emerald-400">
            Instalando atualização... aguarde um instante
          </div>
        ) : etapa === 'concluido' ? (
          <div className="w-full text-center py-2 text-xs font-bold text-emerald-600 dark:text-emerald-400">
            Atualização concluída! Reiniciando...
          </div>
        ) : (
          <div className="flex flex-col-reverse min-[361px]:flex-row items-stretch gap-3 w-full">
            <button
              type="button"
              onClick={handleDepois}
              className="flex-1 min-h-[48px] px-4 py-2.5 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center justify-center cursor-pointer select-none"
            >
              Depois
            </button>
            <button
              type="button"
              onClick={handleAtualizarAgora}
              disabled={!downloadUrl}
              className="flex-1 min-h-[48px] px-4 py-2.5 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-700 hover:from-blue-700 hover:to-indigo-800 disabled:opacity-50 text-white font-bold text-xs shadow-md shadow-blue-600/25 active:scale-95 transition-all flex items-center justify-center gap-2 cursor-pointer select-none"
            >
              {erro ? (
                <>
                  <RefreshCw className="w-4 h-4" />
                  <span>Tentar de novo</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Atualizar agora</span>
                </>
              )}
            </button>
          </div>
        )
      }
    >
      <div className="space-y-3">
        {/* Aviso ao tentar fechar durante o download ou instalação */}
        {avisoFechamento && emAndamento && (
          <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700/60 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <span>
              <strong>Aguarde a atualização terminar.</strong> Não feche esta janela enquanto o pacote está sendo baixado e instalado — seus dados continuam seguros.
            </span>
          </div>
        )}

        {/* Aviso quando exige novo instalador externo */}
        {exigeNovoApk && (
          <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/60 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <span className="font-bold block">
                Esta atualização precisa ser instalada por fora
              </span>
              <span className="text-[11px] text-amber-800 dark:text-amber-300 leading-snug block">
                A versão {versaoExibida} traz mudanças no aplicativo que exigem baixar o novo instalador. Toque em <strong>Baixar nova versão</strong> abaixo. Seus dados continuam seguros.
              </span>
            </div>
          </div>
        )}

        {/* Informações compactas do arquivo */}
        {!exigeNovoApk && downloadUrl && (
          <div className="flex items-center justify-between text-xs p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60">
            <div className="flex items-center gap-2 min-w-0">
              <FileArchive className="w-4 h-4 text-blue-600 dark:text-blue-400 flex-shrink-0" />
              <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                Nova versão{' '}
                <code className="font-mono text-slate-900 dark:text-white font-bold">
                  {versaoExibida}
                </code>
              </span>
            </div>
            {tamanhoFormatado && (
              <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 flex-shrink-0 ml-2">
                {tamanhoFormatado}
              </span>
            )}
          </div>
        )}

        {!downloadUrl && (
          <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-200 text-xs flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0" />
            <span className="font-bold">A versão publicada não tem arquivo para download.</span>
          </div>
        )}

        {/* Aviso ambiente navegador / não-nativo */}
        {avisoNaoNativo && (
          <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <span>
              A instalação automática funciona no aplicativo instalado no celular. Aqui pelo navegador, você pode baixar o pacote pelo botão abaixo.
            </span>
          </div>
        )}

        {/* Mensagem de Erro simples e tranquilizadora */}
        {erro && (
          <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-rose-900 dark:text-rose-200 text-xs space-y-2.5">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <strong className="block font-bold">{erro}</strong>
                <span className="text-[11px] text-rose-800 dark:text-rose-300 leading-snug block">
                  Verifique sua conexão com a internet e toque em <strong>Tentar de novo</strong>.
                </span>
              </div>
            </div>

            {diagnostico && (
              <div className="pt-1 border-t border-rose-200/70 dark:border-rose-900/50">
                <button
                  type="button"
                  onClick={() => setMostrarDetalhesTecnicos((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer"
                >
                  {mostrarDetalhesTecnicos ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                  <span>{mostrarDetalhesTecnicos ? 'Ocultar detalhes técnicos' : 'Ver detalhes técnicos'}</span>
                </button>

                {mostrarDetalhesTecnicos && (
                  <div className="mt-2 space-y-1.5">
                    <div className="flex items-center justify-end">
                      <button
                        type="button"
                        onClick={handleCopiarDiagnostico}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer"
                      >
                        {copiado ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                            <span className="text-emerald-600 dark:text-emerald-400">Copiado!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copiar detalhes</span>
                          </>
                        )}
                      </button>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-900 text-slate-200 font-mono text-[10px] leading-relaxed select-all break-all border border-slate-800 space-y-1.5 overflow-x-auto">
                      <div>
                        <span className="text-slate-400 font-semibold">Arquivo: </span>
                        {nomeArquivo}
                      </div>
                      <div>
                        <span className="text-slate-400 font-semibold">URL: </span>
                        {diagnostico.urlUsada}
                      </div>
                      <div>
                        <span className="text-slate-400 font-semibold">Mensagem: </span>
                        {diagnostico.mensagem}
                      </div>
                      <div>
                        <span className="text-slate-400 font-semibold">Erro completo:</span>
                        <pre className="mt-0.5 p-1.5 bg-slate-950/80 rounded border border-slate-800/80 whitespace-pre-wrap break-all text-[9.5px] text-rose-300">
                          {diagnostico.erroCompletoJson}
                        </pre>
                      </div>
                      {diagnostico.eventoDownloadFailed && (
                        <div>
                          <span className="text-slate-400 font-semibold">Evento downloadFailed:</span>
                          <pre className="mt-0.5 p-1.5 bg-slate-950/80 rounded border border-slate-800/80 whitespace-pre-wrap break-all text-[9.5px] text-amber-300">
                            {diagnostico.eventoDownloadFailed}
                          </pre>
                        </div>
                      )}
                      <div className="flex flex-wrap gap-x-3 pt-0.5">
                        <span>
                          <span className="text-slate-400">App: </span>
                          {versaoAtualExibida}
                        </span>
                        <span>
                          <span className="text-slate-400">Plugin: </span>v{diagnostico.versaoPlugin}
                        </span>
                      </div>
                      <div className="pt-0.5 border-t border-slate-800">
                        <span className="text-slate-400 font-semibold">Acesso (informativo): </span>
                        <span className="text-slate-300">{diagnostico.statusHead || 'N/A'}</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* O que mudou nesta versão */}
        <div className="space-y-1.5">
          <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300">
            O que mudou nesta versão:
          </h4>
          <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 rounded-2xl p-3.5 max-h-36 overflow-y-auto text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
            {notasVersao.trim() ? (
              notasVersao.trim()
            ) : (
              <span className="text-slate-400 italic">
                Melhorias de desempenho e correções gerais no app Em Dia.
              </span>
            )}
          </div>
        </div>

        {/* Barra de Progresso quando estiver atualizando */}
        {atualizando && (
          <div className="pt-1 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
              <span className="truncate pr-2">{statusTexto}</span>
              <span className="font-mono text-blue-600 dark:text-blue-400">{progresso}%</span>
            </div>
            <div className="w-full bg-slate-100 dark:bg-slate-800 h-2.5 rounded-full overflow-hidden border border-slate-200 dark:border-slate-700">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  etapa === 'aplicando' || etapa === 'concluido'
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-600'
                    : 'bg-gradient-to-r from-blue-600 to-indigo-600'
                }`}
                style={{ width: `${progresso}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1.5 text-center">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
              <span>Não feche o aplicativo enquanto atualiza. Seus dados estão seguros.</span>
            </p>
          </div>
        )}

        {/* Botão alternativo para abrir no navegador quando houver erro ou ambiente web */}
        {!exigeNovoApk && downloadUrl && (erro || avisoNaoNativo) && (
          <div className="pt-1">
            <button
              type="button"
              onClick={handleAbrirNoNavegador}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title="Abre a URL direta de download do pacote de atualização"
            >
              <ExternalLink className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Baixar pelo navegador</span>
            </button>
          </div>
        )}
      </div>
    </ModalBase>
  );
};
