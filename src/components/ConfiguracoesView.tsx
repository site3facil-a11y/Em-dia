import React, { useRef, useState, useEffect } from 'react';
import {
  Download,
  Upload,
  FileSpreadsheet,
  RefreshCw,
  HardDrive,
  Info,
  CheckCircle,
  PiggyBank,
  Bell,
  ShieldCheck,
  AlertTriangle,
  HelpCircle,
  ChevronDown,
  ChevronUp,
  Wrench,
  X,
  Globe,
  Sparkles,
  FolderDown,
  Cloud,
  Mail,
  Clock,
  Calculator,
} from 'lucide-react';
import {
  exportarArquivoSqlite,
  DestinoBackupSqlite,
  restaurarArquivoSqlite,
  validarCabecalhoSqlite,
  solicitarPersistenciaStorage,
  verificarPersistenciaStorage,
} from '../db/sqlite';
import {
  gerarCsvParcelas,
  verificarERepararParcelas,
  ResumoReparacaoParcelas,
  recalcularTotaisContas,
  ResumoRecalculoTotais,
} from '../db/repository';
import { formatarMoeda, getHojeString } from '../utils/formatters';
import { ModalAtualizacao, ReleaseInfo } from './ModalAtualizacao';
import { ModalBase } from './ModalBase';
import { CardSenhaAcesso } from './CardSenhaAcesso';
import { CardCopiaSeguranca } from './CardCopiaSeguranca';
import { compararVersoes } from '../utils/versao';
import {
  obterContasComLembrete,
  isLocalNotificationsDisponivel,
  obterConfiguracaoLembretes,
  salvarConfiguracaoLembretes,
  ConfiguracaoLembretes,
  StatusPermissaoLembretes,
  StatusAlarmeExato,
  verificarStatusPermissao,
  solicitarPermissaoLembretes,
  verificarPermissaoAlarmeExato,
  solicitarPermissaoAlarmeExato,
  obterQtdNotificacoesAgendadas,
  obterNotificacoesAgendadasDetalhes,
  ItemNotificacaoAgendadaInfo,
  dispararNotificacaoTeste,
  reagendarNotificacoes,
} from '../utils/lembretes';
import { exportarOuCompartilharArquivo } from '../utils/fileExport';
import {
  checarAtualizacaoAuto,
  adiarAvisoAtualizacao,
  limparIntervaloChecagem,
  ResultadoChecagemAtualizacao,
} from '../utils/autoUpdater';

interface ConfiguracoesViewProps {
  darkMode?: boolean;
  setDarkMode?: (dark: boolean) => void;
  onDadosModificados: () => Promise<void>;
  totalContas?: number;
  totalParcelas?: number;
  totalCategorias?: number;
  onCriarPorquinho?: () => void;
  onAbrirLembretesHoje?: () => void;
  onAtualizacaoEncontrada?: (res: ResultadoChecagemAtualizacao) => void;
  onAdiarAtualizacao?: (versao: string) => void;
  onBloquearAgora?: () => void;
  onCopiaRealizada?: () => void;
}

export const ConfiguracoesView: React.FC<ConfiguracoesViewProps> = ({
  setDarkMode,
  onDadosModificados,
  onCriarPorquinho,
  onAbrirLembretesHoje,
  onAtualizacaoEncontrada,
  onAdiarAtualizacao,
  onBloquearAgora,
  onCopiaRealizada,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [logo3facilDisponivel, setLogo3facilDisponivel] = useState(true);
  const [mensagemSucesso, setMensagemSucesso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [processando, setProcessando] = useState(false);
  const [verificandoAtualizacao, setVerificandoAtualizacao] = useState(false);
  const [modalAtualizacaoAberto, setModalAtualizacaoAberto] = useState(false);
  const [releaseEncontrada, setReleaseEncontrada] = useState<ReleaseInfo | null>(null);
  const [reparandoParcelas, setReparandoParcelas] = useState(false);
  const [resumoReparacao, setResumoReparacao] = useState<ResumoReparacaoParcelas | null>(null);
  const [modalResumoReparacaoAberto, setModalResumoReparacaoAberto] = useState(false);
  const [recalculandoTotais, setRecalculandoTotais] = useState(false);
  const [resumoRecalculo, setResumoRecalculo] = useState<ResumoRecalculoTotais | null>(null);
  const [modalResumoRecalculoAberto, setModalResumoRecalculoAberto] = useState(false);
  const [qtdLembretes, setQtdLembretes] = useState(() => obterContasComLembrete().length);
  const [pluginNotificacoesDisponivel] = useState(() => isLocalNotificationsDisponivel());
  const [configLembretes, setConfigLembretes] = useState<ConfiguracaoLembretes>(() => obterConfiguracaoLembretes());
  const [statusPermissao, setStatusPermissao] = useState<StatusPermissaoLembretes>('prompt');
  const [statusAlarmeExato, setStatusAlarmeExato] = useState<StatusAlarmeExato>('unsupported');
  const [qtdNotificacoesAgendadas, setQtdNotificacoesAgendadas] = useState<number>(0);
  const [agendamentosDetalhes, setAgendamentosDetalhes] = useState<ItemNotificacaoAgendadaInfo[]>([]);
  const [avisoTesteImediato, setAvisoTesteImediato] = useState<string | null>(null);
  const [testandoNotificacao, setTestandoNotificacao] = useState(false);
  const [persistenciaAtiva, setPersistenciaAtiva] = useState<boolean | null>(null);
  const [modalRestaurarAberto, setModalRestaurarAberto] = useState(false);
  const [modalDestinoBackupAberto, setModalDestinoBackupAberto] = useState(false);
  const [bufferRestauracao, setBufferRestauracao] = useState<ArrayBuffer | null>(null);
  const [nomeArquivoRestauracao, setNomeArquivoRestauracao] = useState<string>('');

  const [diasDesdeUltimoBackup, setDiasDesdeUltimoBackup] = useState<number | null>(() => {
    try {
      const ult = localStorage.getItem('em_dia_ultimo_backup_sqlite');
      if (!ult) return 999;
      const dataUlt = new Date(ult);
      const diffMs = Date.now() - dataUlt.getTime();
      return Math.floor(diffMs / (1000 * 60 * 60 * 24));
    } catch {
      return null;
    }
  });

  useEffect(() => {
    verificarPersistenciaStorage().then(setPersistenciaAtiva);
  }, []);

  const handleSolicitarPersistencia = async () => {
    try {
      setProcessando(true);
      const concedida = await solicitarPersistenciaStorage();
      setPersistenciaAtiva(concedida);
      if (concedida) {
        notificarSucesso('Persistência durável ativada com sucesso pelo navegador!');
      } else {
        setErro('O navegador não concedeu persistência durável no momento.');
      }
    } catch (err: any) {
      setErro('Erro ao solicitar persistência: ' + err.message);
    } finally {
      setProcessando(false);
    }
  };

  useEffect(() => {
    const sync = () => {
      setQtdLembretes(obterContasComLembrete().length);
    };
    window.addEventListener('em-dia-lembretes-alterados', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('em-dia-lembretes-alterados', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const notificarSucesso = (msg: string) => {
    setMensagemSucesso(msg);
    setTimeout(() => setMensagemSucesso(null), 4000);
  };

  const atualizarDiagnosticoNotificacoes = async () => {
    if (!pluginNotificacoesDisponivel) return;
    const [perm, exato, agendadas, detalhes] = await Promise.all([
      verificarStatusPermissao(),
      verificarPermissaoAlarmeExato(),
      obterQtdNotificacoesAgendadas(),
      obterNotificacoesAgendadasDetalhes(),
    ]);
    setStatusPermissao(perm);
    setStatusAlarmeExato(exato);
    setQtdNotificacoesAgendadas(agendadas);
    setAgendamentosDetalhes(detalhes);
    if (exato === 'granted') {
      setAvisoTesteImediato(null);
    }
  };

  // Verifica status da permissão nativa, alarme exato e quantidade agendada
  useEffect(() => {
    if (!pluginNotificacoesDisponivel) return;
    atualizarDiagnosticoNotificacoes();

    const aoRetomar = () => {
      atualizarDiagnosticoNotificacoes();
    };
    const aoReagendar = () => {
      atualizarDiagnosticoNotificacoes();
    };

    window.addEventListener('em-dia-app-retomado', aoRetomar);
    window.addEventListener('em-dia-notificacoes-reagendadas', aoReagendar);
    return () => {
      window.removeEventListener('em-dia-app-retomado', aoRetomar);
      window.removeEventListener('em-dia-notificacoes-reagendadas', aoReagendar);
    };
  }, [pluginNotificacoesDisponivel]);

  // Sincroniza configuração de lembretes
  useEffect(() => {
    const handleConfigChange = (e: any) => {
      if (e?.detail) setConfigLembretes(e.detail);
      else setConfigLembretes(obterConfiguracaoLembretes());
    };
    window.addEventListener('em-dia-config-lembretes-alterada', handleConfigChange);
    return () => {
      window.removeEventListener('em-dia-config-lembretes-alterada', handleConfigChange);
    };
  }, []);

  // Solicitar permissão manualmente pelo botão no card
  const handleSolicitarPermissaoManual = async () => {
    if (!pluginNotificacoesDisponivel) return;
    setErro(null);
    const resultado = await solicitarPermissaoLembretes();
    setStatusPermissao(resultado.status);
    if (resultado.concedida) {
      const novaConfig = { ...configLembretes, habilitado: true };
      setConfigLembretes(novaConfig);
      salvarConfiguracaoLembretes(novaConfig);
      await reagendarNotificacoes();
      await atualizarDiagnosticoNotificacoes();
      notificarSucesso('Permissão concedida! Lembretes de vencimento ativados.');
    } else {
      setErro(
        'Permissão de notificações negada. Caso o aviso não apareça mais, habilite em Configurações do Android > Aplicativos > Em Dia > Notificações.'
      );
    }
  };

  // Abrir tela de "Alarmes e lembretes" para horário exato (Android 12+)
  const handleSolicitarAlarmeExato = async () => {
    if (!pluginNotificacoesDisponivel) return;
    setErro(null);
    const novoStatus = await solicitarPermissaoAlarmeExato();
    setStatusAlarmeExato(novoStatus);
    if (novoStatus === 'granted') {
      await reagendarNotificacoes();
      await atualizarDiagnosticoNotificacoes();
      notificarSucesso('Horário exato ativado! Os alertas serão disparados no minuto configurado.');
    }
  };

  // Ligar/Desligar Lembretes de Vencimento
  const handleToggleLembretesHabilitado = async () => {
    if (!pluginNotificacoesDisponivel) return;
    setErro(null);
    const novoHabilitado = !configLembretes.habilitado;

    if (novoHabilitado) {
      const resultado = await solicitarPermissaoLembretes();
      setStatusPermissao(resultado.status);
      if (resultado.concedida) {
        const novaConfig = { ...configLembretes, habilitado: true };
        setConfigLembretes(novaConfig);
        salvarConfiguracaoLembretes(novaConfig);
        await reagendarNotificacoes();
        await atualizarDiagnosticoNotificacoes();
        notificarSucesso('Lembretes de vencimento ativados com sucesso!');
      } else {
        const novaConfig = { ...configLembretes, habilitado: false };
        setConfigLembretes(novaConfig);
        salvarConfiguracaoLembretes(novaConfig);
        setErro('Permissão de notificações negada nas configurações do Android.');
      }
    } else {
      const novaConfig = { ...configLembretes, habilitado: false };
      setConfigLembretes(novaConfig);
      salvarConfiguracaoLembretes(novaConfig);
      await reagendarNotificacoes();
      await atualizarDiagnosticoNotificacoes();
      notificarSucesso('Lembretes de vencimento desativados.');
    }
  };

  // Alterar Horário do Lembrete
  const handleMudarHorario = (novoHorario: string) => {
    if (!novoHorario) return;
    const novaConfig = { ...configLembretes, horario: novoHorario };
    setConfigLembretes(novaConfig);
    salvarConfiguracaoLembretes(novaConfig);
    reagendarNotificacoes()
      .then(() => atualizarDiagnosticoNotificacoes())
      .catch(() => {});
    notificarSucesso(`Horário do lembrete alterado para ${novoHorario}.`);
  };

  // Alternar Opções de Antecedência
  const handleToggleAntecedencia = (chave: 'noDia' | 'umDiaAntes' | 'tresDiasAntes') => {
    const novoValor = !configLembretes.antecedencia[chave];
    const totalAtivos = [
      chave === 'noDia' ? novoValor : configLembretes.antecedencia.noDia,
      chave === 'umDiaAntes' ? novoValor : configLembretes.antecedencia.umDiaAntes,
      chave === 'tresDiasAntes' ? novoValor : configLembretes.antecedencia.tresDiasAntes,
    ].filter(Boolean).length;

    if (totalAtivos === 0) {
      setErro('Selecione pelo menos uma antecedência para os lembretes.');
      return;
    }

    const novaConfig = {
      ...configLembretes,
      antecedencia: {
        ...configLembretes.antecedencia,
        [chave]: novoValor,
      },
    };
    setConfigLembretes(novaConfig);
    salvarConfiguracaoLembretes(novaConfig);
    reagendarNotificacoes()
      .then(() => atualizarDiagnosticoNotificacoes())
      .catch(() => {});
  };

  // Testar Notificação
  const handleTestarNotificacao = async () => {
    try {
      setTestandoNotificacao(true);
      setErro(null);
      setAvisoTesteImediato(null);
      const res = await dispararNotificacaoTeste();
      await atualizarDiagnosticoNotificacoes();
      if (res.sucesso) {
        if (res.imediata) {
          setAvisoTesteImediato(
            'A notificação de teste disparou na hora porque não usa agendamento. Para que os lembretes das contas a vencer toquem no horário exato, toque em "Ativar horário exato" acima.'
          );
        } else {
          notificarSucesso('Notificação de teste agendada com alarme exato para daqui a 5 segundos!');
        }
      } else {
        setErro(res.mensagem || 'Falha ao agendar teste de notificação.');
      }
    } catch (err: any) {
      setErro(err?.message || 'Erro ao testar notificação.');
    } finally {
      setTestandoNotificacao(false);
    }
  };

  // Verificar e Reparar Parcelas Faltantes (Item 4)
  const handleVerificarEReparar = async () => {
    try {
      setReparandoParcelas(true);
      setErro(null);
      const resumo = await verificarERepararParcelas();
      setResumoReparacao(resumo);
      setModalResumoReparacaoAberto(true);
      await onDadosModificados();
      if (resumo.parcelasGeradas > 0) {
        notificarSucesso(`Reparação concluída: ${resumo.parcelasGeradas} parcelas faltantes geradas com sucesso!`);
      } else {
        notificarSucesso('Todas as contas e parcelas estão corretas e completas.');
      }
    } catch (err: any) {
      setErro('Erro ao verificar e reparar parcelas: ' + (err?.message || err));
    } finally {
      setReparandoParcelas(false);
    }
  };

  // Recalcular Totais das Contas de forma idempotente (Item 4)
  const handleRecalcularTotais = async () => {
    try {
      setRecalculandoTotais(true);
      setErro(null);
      const resumo = await recalcularTotaisContas();
      setResumoRecalculo(resumo);
      setModalResumoRecalculoAberto(true);
      await onDadosModificados();
      if (resumo.contasCorrigidas > 0) {
        notificarSucesso(`Totais recalculados: ${resumo.contasCorrigidas} conta(s) corrigida(s) com sucesso!`);
      } else {
        notificarSucesso('Todos os totais das contas já estavam perfeitamente calculados e sincronizados.');
      }
    } catch (err: any) {
      setErro('Erro ao recalcular totais: ' + (err?.message || err));
    } finally {
      setRecalculandoTotais(false);
    }
  };

  // Verificar Atualização no GitHub com Mensagens Separadas (Item 7 e Item 4)
  const handleVerificarAtualizacao = async () => {
    setErro(null);
    setMensagemSucesso(null);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErro('Sem conexão com a internet');
      return;
    }

    try {
      setVerificandoAtualizacao(true);
      limparIntervaloChecagem();

      const resultado = await checarAtualizacaoAuto({
        versaoAtual: __APP_VERSION__,
        nativeBuildAtual: typeof __NATIVE_BUILD__ === 'number' ? __NATIVE_BUILD__ : 3,
        ignorarIntervalo: true,
      });

      if (resultado && resultado.temAtualizacao) {
        onAtualizacaoEncontrada?.(resultado);
        setReleaseEncontrada(resultado.release);
        setModalAtualizacaoAberto(true);
        return;
      }

      // Se não encontrou versão superior via checagem semântica
      const versaoAtualLimpa = __APP_VERSION__.replace(/^v/i, '');
      notificarSucesso(`Você já está na versão mais recente (v${versaoAtualLimpa}).`);
    } catch (err: any) {
      console.error('Erro ao verificar atualizações:', err);
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setErro('Sem conexão com a internet');
      } else {
        setErro('Não foi possível consultar as atualizações');
      }
    } finally {
      setVerificandoAtualizacao(false);
    }
  };

  // Executar Backup do Arquivo .sqlite conforme o destino escolhido
  const handleExecutarBackupSqlite = async (destino: DestinoBackupSqlite) => {
    try {
      setProcessando(true);
      setErro(null);
      setModalDestinoBackupAberto(false);
      const fileName = await exportarArquivoSqlite(destino);
      if (destino === 'documentos') {
        notificarSucesso(`Backup "${fileName}" salvo com sucesso na pasta Documentos!`);
      } else if (destino === 'drive') {
        notificarSucesso(`Backup "${fileName}" enviado para o Google Drive!`);
      } else if (destino === 'email') {
        notificarSucesso(`Backup "${fileName}" preparado e enviado para seu app de e-mail!`);
      }
    } catch (err: any) {
      setErro('Falha ao exportar banco de dados SQLite: ' + (err?.message || 'Erro desconhecido.'));
    } finally {
      setProcessando(false);
    }
  };

  // Restaurar Arquivo .sqlite com validação e confirmação segura
  const handleSelecionarArquivoSqlite = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setProcessando(true);
      setErro(null);
      const buffer = await file.arrayBuffer();
      if (!validarCabecalhoSqlite(buffer)) {
        setErro('Arquivo inválido: o cabeçalho "SQLite format 3" não foi encontrado no arquivo selecionado.');
        e.target.value = '';
        return;
      }
      setBufferRestauracao(buffer);
      setNomeArquivoRestauracao(file.name);
      setModalRestaurarAberto(true);
    } catch (err: any) {
      setErro('Erro ao ler arquivo: ' + (err?.message || 'Falha ao processar arquivo.'));
    } finally {
      setProcessando(false);
      e.target.value = '';
    }
  };


  const handleExecutarRestauracao = async (fazerBackupAntes: boolean) => {
    if (!bufferRestauracao) return;
    try {
      setProcessando(true);
      setModalRestaurarAberto(false);
      if (fazerBackupAntes) {
        await exportarArquivoSqlite();
      }
      await restaurarArquivoSqlite(bufferRestauracao);
      await onDadosModificados();
      const nomeRestaurado = nomeArquivoRestauracao;
      setBufferRestauracao(null);
      setNomeArquivoRestauracao('');
      notificarSucesso(`Banco de dados SQLite restaurado com sucesso a partir de "${nomeRestaurado}"!`);
    } catch (err: any) {
      setErro('Erro ao restaurar banco: ' + (err.message || 'Arquivo inválido.'));
    } finally {
      setProcessando(false);
    }
  };

  // Exportar Relatório CSV
  const handleExportarCsv = async () => {
    try {
      setProcessando(true);
      setErro(null);
      const csvContent = await gerarCsvParcelas();
      const hoje = getHojeString();
      const fileName = `relatorio_contas_parcelas_${hoje}.csv`;

      await exportarOuCompartilharArquivo({
        fileName,
        data: csvContent,
        mimeType: 'text/csv;charset=utf-8;',
        dialogTitle: 'Salvar backup',
        title: fileName,
      });

      notificarSucesso(`Relatório "${fileName}" exportado com sucesso!`);
    } catch (err: any) {
      setErro('Falha ao exportar relatório CSV: ' + (err?.message || 'Erro desconhecido.'));
    } finally {
      setProcessando(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {/* Notificações de Sucesso ou Erro */}
      {mensagemSucesso && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs sm:text-sm font-semibold flex items-center gap-2.5 animate-in fade-in">
          <CheckCircle className="w-5 h-5 flex-shrink-0 text-emerald-600" />
          <span>{mensagemSucesso}</span>
        </div>
      )}

      {erro && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300 text-xs sm:text-sm font-semibold flex items-center gap-2.5">
          <Info className="w-5 h-5 flex-shrink-0 text-rose-600" />
          <span>{erro}</span>
        </div>
      )}

      {/* Atualização do App pelo GitHub */}
      <div className="bg-white dark:bg-slate-900 p-5 sm:p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white flex items-center justify-center shadow-md shadow-blue-500/20">
              <RefreshCw className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Versão {__APP_VERSION__}
                </h4>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/80 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                  Atualização
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Verifique novas versões pelo GitHub
              </p>
            </div>
          </div>

          <button
            onClick={handleVerificarAtualizacao}
            disabled={verificandoAtualizacao}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-700 hover:from-blue-700 hover:to-indigo-800 active:scale-95 text-white font-bold text-xs shadow-md shadow-blue-500/20 transition-all cursor-pointer disabled:opacity-50"
            title="Consultar novas versões no GitHub"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${verificandoAtualizacao ? 'animate-spin' : ''}`} />
            <span>{verificandoAtualizacao ? 'Verificando...' : 'Verificar atualização'}</span>
          </button>
        </div>
      </div>

      {/* Senha de Acesso (PIN local e biometria opcional) */}
      <CardSenhaAcesso onBloquearAgora={onBloquearAgora} />

      {/* Cópia de segurança simples (arquivo único com data, sem incluir a senha) */}
      <CardCopiaSeguranca
        onDadosModificados={onDadosModificados}
        setDarkMode={setDarkMode}
        onCopiaRealizada={onCopiaRealizada}
      />

      {/* Card Porquinho de Economias (Metas Parceladas) */}
      <div className="bg-gradient-to-br from-emerald-950 via-slate-900 to-teal-950 p-5 rounded-3xl border border-emerald-800/40 text-white shadow-lg space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center border border-emerald-500/30 flex-shrink-0">
              <PiggyBank className="w-7 h-7" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-extrabold text-base text-white">Porquinho de Economias</h3>
                <span className="text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 px-2 py-0.5 rounded-full font-bold">
                  Metas
                </span>
              </div>
              <p className="text-xs text-emerald-300/80 mt-1">
                Poupe dinheiro parcelado mês a mês para si mesmo (ex: meta de R$ 1.200 em 12 parcelas de R$ 100/mês).
              </p>
            </div>
          </div>
        </div>

        <div className="pt-2">
          <button
            onClick={onCriarPorquinho}
            className="w-full py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 active:scale-98 text-white font-extrabold text-xs shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            <PiggyBank className="w-4 h-4" />
            <span>+ Criar Porquinho (Meta Parcelada)</span>
          </button>
        </div>
      </div>

      {/* Lembretes de Vencimento (Notificações Android e In-App) */}
      {!pluginNotificacoesDisponivel ? (
        <div className="bg-white dark:bg-slate-900 p-5 sm:p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center border border-amber-500/20">
              <Bell className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Lembretes de vencimento
              </h4>
              <p className="text-xs font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                Recurso exige o app mais recente
              </p>
            </div>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            As notificações nativas do sistema Android requerem a versão instalada mais recente do aplicativo. Enquanto isso, você continua recebendo os avisos complementares dentro do próprio aplicativo ao abri-lo.
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 p-5 sm:p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
          {/* Cabeçalho com Interruptor ligar/desligar */}
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-500 to-amber-600 text-white flex items-center justify-center shadow-md shadow-amber-500/20">
                <Bell className="w-5 h-5 fill-white" />
              </div>
              <div>
                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Lembretes de vencimento
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Notificações do Android para parcelas a vencer
                </p>
              </div>
            </div>

            {/* Interruptor Ligar/Desligar */}
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={configLembretes.habilitado}
                onChange={handleToggleLembretesHabilitado}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-slate-200 peer-focus:outline-hidden rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-slate-600 peer-checked:bg-amber-500"></div>
            </label>
          </div>

          {/* Status da Permissão + Botão direto para autorizar */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-slate-500 font-medium">Permissão de notificações:</span>
                {statusPermissao === 'granted' ? (
                  <span className="font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                    ✓ Concedida
                  </span>
                ) : statusPermissao === 'denied' ? (
                  <span className="font-bold px-2.5 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                    ✕ Negada
                  </span>
                ) : (
                  <span className="font-bold px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                    Não solicitada
                  </span>
                )}
              </div>

              {statusPermissao !== 'granted' && (
                <button
                  type="button"
                  onClick={handleSolicitarPermissaoManual}
                  className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-[11px] shadow-xs transition-all cursor-pointer"
                >
                  Permitir notificações
                </button>
              )}
            </div>

            {/* Status do Alarme Exato (Android 12+) */}
            {statusAlarmeExato !== 'unsupported' && (
              <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-slate-500 font-medium">Horário exato (Alarmes):</span>
                  {statusAlarmeExato === 'granted' ? (
                    <span className="font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                      ✓ Ativo
                    </span>
                  ) : (
                    <span className="font-bold px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                      Aproximado (pode atrasar)
                    </span>
                  )}
                </div>

                {statusAlarmeExato !== 'granted' && (
                  <button
                    type="button"
                    onClick={handleSolicitarAlarmeExato}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 dark:bg-slate-700 hover:bg-slate-900 dark:hover:bg-slate-600 text-white font-bold text-[11px] shadow-xs transition-all cursor-pointer"
                  >
                    Ativar horário exato
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Explicação caso a permissão tenha sido negada */}
          {statusPermissao === 'denied' && (
            <div className="p-3.5 rounded-xl bg-rose-50/80 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-800 dark:text-rose-200 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <span>⚠️</span>
                <span>Como liberar permissão no Android</span>
              </p>
              <p className="text-[11px] leading-relaxed">
                Para ativar os lembretes, abra as <strong>Configurações do Android &gt; Aplicativos &gt; Em Dia &gt; Notificações</strong> e marque <strong>Permitir notificações</strong>.
              </p>
            </div>
          )}

          {/* Alerta persistente quando notificações estão liberadas, mas Horário Exato está bloqueado no Android 12+ */}
          {statusPermissao === 'granted' && statusAlarmeExato === 'denied' && (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-2">
              <p className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0" />
                <span>Horário exato desativado no Android</span>
              </p>
              <p className="text-[11px] leading-relaxed">
                O <strong>teste de notificação</strong> aparece na hora porque dispara imediatamente. Já os <strong>lembretes de contas a vencer</strong> dependem do alarme do Android: sem a permissão de <strong>Alarmes e lembretes</strong>, o sistema atrasa ou bloqueia o disparo no horário escolhido.
              </p>
              <button
                type="button"
                onClick={handleSolicitarAlarmeExato}
                className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] shadow-xs transition-all cursor-pointer"
              >
                Ativar horário exato agora
              </button>
            </div>
          )}

          {/* Opções de Configuração quando habilitado */}
          {configLembretes.habilitado && (
            <div className="space-y-3.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              {/* Horário do Lembrete */}
              <div className="flex items-center justify-between gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-slate-500" />
                    <span>Horário do lembrete</span>
                  </label>
                  <p className="text-[11px] text-slate-400">
                    Horário em que o alerta é disparado (padrão 09:00)
                  </p>
                </div>
                <input
                  type="time"
                  value={configLembretes.horario}
                  onChange={(e) => handleMudarHorario(e.target.value)}
                  className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono font-bold text-slate-800 dark:text-slate-200 focus:outline-hidden focus:ring-2 focus:ring-amber-500/20"
                />
              </div>

              {/* Antecedência (Seleção múltipla) */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  Antecedência:
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {/* No dia */}
                  <button
                    type="button"
                    onClick={() => handleToggleAntecedencia('noDia')}
                    className={`p-2.5 rounded-xl text-xs font-bold border transition-all text-center cursor-pointer ${
                      configLembretes.antecedencia.noDia
                        ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 shadow-2xs'
                        : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-400'
                    }`}
                  >
                    No dia
                  </button>

                  {/* 1 dia antes */}
                  <button
                    type="button"
                    onClick={() => handleToggleAntecedencia('umDiaAntes')}
                    className={`p-2.5 rounded-xl text-xs font-bold border transition-all text-center cursor-pointer ${
                      configLembretes.antecedencia.umDiaAntes
                        ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 shadow-2xs'
                        : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-400'
                    }`}
                  >
                    1 dia antes
                  </button>

                  {/* 3 dias antes */}
                  <button
                    type="button"
                    onClick={() => handleToggleAntecedencia('tresDiasAntes')}
                    className={`p-2.5 rounded-xl text-xs font-bold border transition-all text-center cursor-pointer ${
                      configLembretes.antecedencia.tresDiasAntes
                        ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 shadow-2xs'
                        : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-400'
                    }`}
                  >
                    3 dias antes
                  </button>
                </div>
              </div>

              {/* Informação sobre o Sininho individual e alertas armados */}
              <div className="space-y-1 pt-1 text-[11px] text-slate-500">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span>
                    {qtdLembretes > 0
                      ? `${qtdLembretes} conta(s) com sininho 🔔 ativo.`
                      : 'Sem sininho individual (todas as pendentes serão notificadas).'}
                  </span>
                  {onAbrirLembretesHoje && (
                    <button
                      type="button"
                      onClick={onAbrirLembretesHoje}
                      className="font-bold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      Ver Lembretes do Dia
                    </button>
                  )}
                </div>
                {statusPermissao === 'granted' && (
                  <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    {qtdNotificacoesAgendadas > 0
                      ? `${qtdNotificacoesAgendadas} notificação(ões) agendada(s) no Android para os próximos 45 dias.`
                      : 'Nenhuma notificação pendente agendada para os próximos 45 dias (verifique se há contas a vencer após este horário).'}
                  </p>
                )}

                {/* Lista dos próximos alertas efetivamente gravados no Android */}
                {statusPermissao === 'granted' && agendamentosDetalhes.length > 0 && (
                  <div className="mt-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 space-y-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Próximos alertas programados no aparelho:
                    </span>
                    {agendamentosDetalhes.slice(0, 5).map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 text-[11px] text-slate-700 dark:text-slate-300"
                      >
                        <span className="truncate font-medium">{item.corpo}</span>
                        <span className="flex items-center gap-1 flex-shrink-0 font-mono text-[10px]">
                          <span className="text-slate-500 dark:text-slate-400">
                            {item.dataHoraFormatada}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded font-bold ${
                              item.exato
                                ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                                : 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {item.exato ? 'Exato' : 'Aprox.'}
                          </span>
                        </span>
                      </div>
                    ))}
                    {agendamentosDetalhes.length > 5 && (
                      <span className="text-[10px] text-slate-400 block">
                        + {agendamentosDetalhes.length - 5} alerta(s) nas próximas datas.
                      </span>
                    )}
                  </div>
                )}
              </div>

              {avisoTesteImediato && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                  <strong>Teste enviado agora!</strong> {avisoTesteImediato}
                </div>
              )}

              {/* Botão Testar notificação */}
              <div className="pt-1">
                <button
                  type="button"
                  onClick={handleTestarNotificacao}
                  disabled={testandoNotificacao}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 active:scale-98 text-white font-bold text-xs shadow-md shadow-amber-500/20 transition-all cursor-pointer disabled:opacity-50"
                >
                  <Bell className={`w-3.5 h-3.5 ${testandoNotificacao ? 'animate-bounce' : ''}`} />
                  <span>{testandoNotificacao ? 'Enviando teste...' : 'Testar notificação'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Aviso complementar dentro do app */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
            <p className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <span>💡</span>
              <span>Avisos no sistema e economia de bateria</span>
            </p>
            <p className="leading-relaxed">
              Além das notificações do Android nos horários configurados, o app exibe um resumo ao ser aberto. Em aparelhos Xiaomi, Samsung ou Motorola, defina a bateria do <strong>Em Dia</strong> como <strong>Sem restrições</strong> nas configurações do Android para garantir o disparo com a tela bloqueada.
            </p>
          </div>
        </div>
      )}

      {/* Integridade & Reparação de Parcelas (Item 4) */}
      <div className="bg-white dark:bg-slate-900 p-5 sm:p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 flex items-center justify-center border border-indigo-200 dark:border-indigo-800">
              <Wrench className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Verificar e Reparar Parcelas
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Para cada conta com menos parcelas do que total_parcelas, gera as que faltam, sem duplicar nem alterar as pagas.
              </p>
            </div>
          </div>

          <button
            onClick={handleVerificarEReparar}
            disabled={reparandoParcelas}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold text-xs shadow-md shadow-indigo-600/20 transition-all cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${reparandoParcelas ? 'animate-spin' : ''}`} />
            <span>{reparandoParcelas ? 'Verificando...' : 'Verificar e reparar parcelas'}</span>
          </button>
        </div>
      </div>

      {/* Recalcular Totais das Contas (Item 4) */}
      <div className="bg-white dark:bg-slate-900 p-5 sm:p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-blue-50 dark:bg-blue-950/80 text-blue-600 dark:text-blue-400 flex items-center justify-center border border-blue-200 dark:border-blue-800">
              <Calculator className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Recalcular Totais das Contas
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Sincroniza o valor total contratado de cada conta somando as linhas reais de suas parcelas no SQLite.
              </p>
            </div>
          </div>

          <button
            onClick={handleRecalcularTotais}
            disabled={recalculandoTotais}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold text-xs shadow-md shadow-blue-600/20 transition-all cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${recalculandoTotais ? 'animate-spin' : ''}`} />
            <span>{recalculandoTotais ? 'Recalculando...' : 'Recalcular totais'}</span>
          </button>
        </div>
      </div>

      {/* Persistência de Armazenamento Local (Storage Persistence) */}
      <div className="bg-white dark:bg-slate-900 p-5 sm:p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-teal-50 dark:bg-teal-950/80 text-teal-600 dark:text-teal-400 flex items-center justify-center border border-teal-200 dark:border-teal-800">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Proteção Durável do Navegador
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Garante que o navegador não apague o banco IndexedDB durante limpezas automáticas de memória.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`font-bold px-2 py-0.5 rounded-full text-[11px] ${
                persistenciaAtiva
                  ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              {persistenciaAtiva ? '✓ Protegido' : 'Padrão'}
            </span>
            {!persistenciaAtiva && (
              <button
                onClick={handleSolicitarPersistencia}
                disabled={processando}
                className="px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs transition-colors cursor-pointer"
              >
                Ativar Proteção
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Backup & Restauração do Arquivo .sqlite */}
      <div className="bg-white dark:bg-slate-900 p-5 sm:p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
        <div>
          <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-blue-600" />
            <span>Backup e Restauração de Arquivo SQLite</span>
          </h4>
          <p className="text-xs text-slate-500 mt-0.5">
            Faça download do banco de dados relacional completo em formato binário padrão <strong className="font-mono text-slate-700 dark:text-slate-300">.sqlite</strong> (compatível com SQLite Browser, DBeaver e Python) ou restaure uma cópia prévia.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          {/* Baixar .sqlite */}
          <button
            onClick={() => setModalDestinoBackupAberto(true)}
            disabled={processando}
            className="flex items-center justify-center gap-2 p-3.5 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 hover:bg-blue-100 font-semibold text-xs transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Baixar Arquivo SQLite (.sqlite)</span>
          </button>

          {/* Restaurar .sqlite */}
          <div>
            <input
              type="file"
              ref={fileInputRef}
              accept=".sqlite,.db"
              onChange={handleSelecionarArquivoSqlite}
              className="hidden"
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={processando}
              className="w-full flex items-center justify-center gap-2 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-750 font-semibold text-xs transition-colors cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Restaurar Arquivo .sqlite</span>
            </button>
          </div>
        </div>


        {/* Exportação CSV */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h5 className="text-xs font-bold text-slate-800 dark:text-slate-200">
              Exportar para Planilha (CSV)
            </h5>
            <p className="text-[11px] text-slate-500">
              Gera um arquivo compatível com Excel (BOM UTF-8 e separador ;) com todas as parcelas e valores.
            </p>
          </div>
          <button
            onClick={handleExportarCsv}
            disabled={processando}
            className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-xs transition-colors flex-shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Exportar CSV</span>
          </button>
        </div>
      </div>

      {/* Modal de Confirmação Segura de Restauração SQLite */}
      <ModalBase
        aberto={modalRestaurarAberto}
        onFechar={() => {
          setModalRestaurarAberto(false);
          setBufferRestauracao(null);
        }}
        icone={<AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" />}
        titulo="Substituir Banco de Dados?"
        tamanhoMaximo="max-w-md"
        rodape={
          <div className="flex flex-col gap-2 w-full">
            <button
              type="button"
              onClick={() => handleExecutarRestauracao(true)}
              disabled={processando}
              className="w-full min-h-[48px] py-2.5 px-4 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Baixar Backup Atual e Restaurar</span>
            </button>
            <div className="flex flex-col-reverse min-[361px]:flex-row gap-2 w-full">
              <button
                type="button"
                onClick={() => {
                  setModalRestaurarAberto(false);
                  setBufferRestauracao(null);
                }}
                disabled={processando}
                className="flex-1 min-h-[44px] py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold text-xs transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => handleExecutarRestauracao(false)}
                disabled={processando}
                className="flex-1 min-h-[44px] py-2 px-3 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-bold text-xs transition-colors cursor-pointer"
              >
                Substituir Sem Baixar
              </button>
            </div>
          </div>
        }
      >
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          A restauração do arquivo <strong>{nomeArquivoRestauracao}</strong> irá <strong>substituir todos os lançamentos atuais</strong> do app pelos registros deste backup.
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
          Deseja salvar uma cópia de segurança do estado atual antes de substituir?
        </p>
      </ModalBase>

      {/* Modal Resumo da Verificação e Reparação de Parcelas (Item 4) */}
      <ModalBase
        aberto={modalResumoReparacaoAberto && !!resumoReparacao}
        onFechar={() => setModalResumoReparacaoAberto(false)}
        icone={<Wrench className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />}
        titulo="Resultado da Reparação"
        subtitulo="Verificação de integridade das parcelas"
        tamanhoMaximo="max-w-md"
        rodape={
          <button
            type="button"
            onClick={() => setModalResumoReparacaoAberto(false)}
            className="w-full min-h-[48px] py-2.5 px-4 rounded-2xl bg-slate-900 dark:bg-slate-800 text-white font-bold text-xs hover:bg-slate-800 transition-colors cursor-pointer select-none"
          >
            Concluir
          </button>
        }
      >
        {resumoReparacao && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                <span className="text-[10px] text-slate-400 block font-bold">Verificadas</span>
                <span className="text-base font-mono font-extrabold text-slate-900 dark:text-white">
                  {resumoReparacao.contasVerificadas}
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-100 dark:border-indigo-900">
                <span className="text-[10px] text-indigo-500 dark:text-indigo-300 block font-bold">Reparadas</span>
                <span className="text-base font-mono font-extrabold text-indigo-600 dark:text-indigo-400">
                  {resumoReparacao.contasReparadas}
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-100 dark:border-emerald-900">
                <span className="text-[10px] text-emerald-600 dark:text-emerald-300 block font-bold">Geradas</span>
                <span className="text-base font-mono font-extrabold text-emerald-600 dark:text-emerald-400">
                  {resumoReparacao.parcelasGeradas}
                </span>
              </div>
            </div>

            {resumoReparacao.detalhes.length > 0 ? (
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                  Contas que receberam parcelas faltantes:
                </span>
                {resumoReparacao.detalhes.map((d) => (
                  <div
                    key={d.contaId}
                    className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 text-xs flex justify-between items-center"
                  >
                    <span className="font-semibold text-slate-800 dark:text-slate-200 truncate pr-2">
                      {d.descricao}
                    </span>
                    <span className="font-mono text-indigo-600 dark:text-indigo-400 font-bold whitespace-nowrap">
                      +{d.geradas} parcelas ({d.totalEsperado}x)
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-3 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/60 dark:border-emerald-900/40 text-emerald-800 dark:text-emerald-300 text-xs flex items-center gap-2">
                <CheckCircle className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                <span>Nenhuma inconsistência encontrada. Todas as contas possuem o número correto de parcelas!</span>
              </div>
            )}
          </div>
        )}
      </ModalBase>

      {/* Modal Resumo do Recálculo de Totais das Contas (Item 4) */}
      <ModalBase
        aberto={modalResumoRecalculoAberto && !!resumoRecalculo}
        onFechar={() => setModalResumoRecalculoAberto(false)}
        icone={<Calculator className="w-5 h-5 text-blue-600 dark:text-blue-400" />}
        titulo="Recálculo de Totais"
        subtitulo="Sincronização com a soma real das parcelas"
        tamanhoMaximo="max-w-md"
        rodape={
          <button
            type="button"
            onClick={() => setModalResumoRecalculoAberto(false)}
            className="w-full min-h-[48px] py-2.5 px-4 rounded-2xl bg-slate-900 dark:bg-slate-800 text-white font-bold text-xs hover:bg-slate-800 transition-colors cursor-pointer select-none"
          >
            Concluir
          </button>
        }
      >
        {resumoRecalculo && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 text-center">
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                <span className="text-[10px] text-slate-400 block font-bold">Contas Verificadas</span>
                <span className="text-base font-mono font-extrabold text-slate-900 dark:text-white">
                  {resumoRecalculo.contasVerificadas}
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-blue-50 dark:bg-blue-950/60 border border-blue-100 dark:border-blue-900">
                <span className="text-[10px] text-blue-500 dark:text-blue-300 block font-bold">Contas Corrigidas</span>
                <span className="text-base font-mono font-extrabold text-blue-600 dark:text-blue-400">
                  {resumoRecalculo.contasCorrigidas}
                </span>
              </div>
            </div>

            {resumoRecalculo.detalhes.length > 0 ? (
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                  Contas com valor total corrigido:
                </span>
                {resumoRecalculo.detalhes.map((d) => (
                  <div
                    key={d.contaId}
                    className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 text-xs flex justify-between items-center"
                  >
                    <span className="font-semibold text-slate-800 dark:text-slate-200 truncate pr-2">
                      {d.descricao}
                    </span>
                    <span className="font-mono text-emerald-600 dark:text-emerald-400 font-bold whitespace-nowrap">
                      {formatarMoeda(d.valorAnterior)} ➔ {formatarMoeda(d.valorNovo)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-3 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/60 dark:border-emerald-900/40 text-emerald-800 dark:text-emerald-300 text-xs flex items-center gap-2">
                <CheckCircle className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                <span>Todos os totais das contas já estavam perfeitamente calculados e sincronizados!</span>
              </div>
            )}
          </div>
        )}
      </ModalBase>

      {/* Modal de Escolha de Destino de Backup SQLite */}
      <ModalBase
        aberto={modalDestinoBackupAberto}
        onFechar={() => setModalDestinoBackupAberto(false)}
        icone={<HardDrive className="w-5 h-5 text-blue-600 dark:text-blue-400" />}
        titulo="Salvar Backup SQLite"
        subtitulo="Onde você deseja salvar seu arquivo de backup?"
        tamanhoMaximo="max-w-md"
        rodape={
          <button
            type="button"
            onClick={() => setModalDestinoBackupAberto(false)}
            className="w-full min-h-[48px] py-2.5 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold text-xs transition-colors cursor-pointer select-none"
          >
            Cancelar
          </button>
        }
      >
        <div className="space-y-2.5">
          {/* Opção 1: Salvar no Celular (Pasta Documentos) */}
          <button
            onClick={() => handleExecutarBackupSqlite('documentos')}
            disabled={processando}
            className="w-full text-left p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500 bg-slate-50/50 dark:bg-slate-850 hover:bg-blue-50/50 dark:hover:bg-blue-950/30 transition-all flex items-center gap-3.5 group cursor-pointer"
          >
            <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center flex-shrink-0 group-hover:scale-105 transition-transform">
              <FolderDown className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                Salvar no Celular (Pasta Documentos)
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
                Grava o arquivo diretamente no armazenamento do seu aparelho
              </p>
            </div>
          </button>

          {/* Opção 2: Salvar no Google Drive */}
          <button
            onClick={() => handleExecutarBackupSqlite('drive')}
            disabled={processando}
            className="w-full text-left p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 hover:border-emerald-500 dark:hover:border-emerald-500 bg-slate-50/50 dark:bg-slate-850 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/30 transition-all flex items-center gap-3.5 group cursor-pointer"
          >
            <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center flex-shrink-0 group-hover:scale-105 transition-transform">
              <Cloud className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors">
                Salvar no Google Drive
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
                Envia o arquivo diretamente para sua conta do Google Drive
              </p>
            </div>
          </button>

          {/* Opção 3: Enviar por E-mail */}
          <button
            onClick={() => handleExecutarBackupSqlite('email')}
            disabled={processando}
            className="w-full text-left p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 hover:border-amber-500 dark:hover:border-amber-500 bg-slate-50/50 dark:bg-slate-850 hover:bg-amber-50/50 dark:hover:bg-amber-950/30 transition-all flex items-center gap-3.5 group cursor-pointer"
          >
            <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 flex items-center justify-center flex-shrink-0 group-hover:scale-105 transition-transform">
              <Mail className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors">
                Enviar para o E-mail
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
                Abre seu aplicativo de e-mail (Gmail/Outlook) com o backup anexado
              </p>
            </div>
          </button>
        </div>
      </ModalBase>

      {/* Créditos discretos do desenvolvedor */}
      <div className="pt-2 pb-1">
        <a
          href="https://www.3facil.com"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-3 px-4 py-3 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 bg-white/70 dark:bg-slate-900/60 hover:bg-slate-50 dark:hover:bg-slate-900 transition-colors cursor-pointer"
        >
          {/* Espaço reservado para o logotipo oficial da 3facil (public/3facil-logo.png) */}
          <div className="w-9 h-9 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-center flex-shrink-0 overflow-hidden">
            {logo3facilDisponivel && (
              <img
                src="./3facil-logo.png"
                alt="Logotipo 3facil"
                className="w-full h-full object-contain p-1"
                onError={() => setLogo3facilDisponivel(false)}
              />
            )}
          </div>
          <div className="text-left leading-tight">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
              3facil.com
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
              Desenvolvido pela 3facil
            </span>
          </div>
        </a>
      </div>

      {/* Modal de Atualização do GitHub */}
      <ModalAtualizacao
        aberto={modalAtualizacaoAberto}
        onFechar={() => setModalAtualizacaoAberto(false)}
        onAdiar={() => {
          const v = releaseEncontrada?.version || releaseEncontrada?.tag_name || '';
          if (v) {
            adiarAvisoAtualizacao(v);
            onAdiarAtualizacao?.(v);
          }
          setModalAtualizacaoAberto(false);
        }}
        release={releaseEncontrada}
        versaoAtual={__APP_VERSION__}
      />
    </div>
  );
};
