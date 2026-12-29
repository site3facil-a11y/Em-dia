/**
 * Aplicativo Minhas Despesas - Controle Simples de Contas com SQLite
 * Inspirado no design direto e funcional do app mobile "Minhas Despesas"
 */
import React, { useState, useEffect, useCallback } from 'react';
import { TopAppBar } from './components/TopAppBar';
import { BottomNavigation } from './components/BottomNavigation';
import { ListaMinhasDespesas } from './components/ListaMinhasDespesas';
import { GraficosSimplesView } from './components/GraficosSimplesView';
import { ParcelamentosView } from './components/ParcelamentosView';
import { CategoriasSimplesView } from './components/CategoriasSimplesView';
import { ConfiguracoesView } from './components/ConfiguracoesView';

import { ModalNovaConta } from './components/ModalNovaConta';
import { ModalCriarPorquinho } from './components/ModalCriarPorquinho';
import { BannerAtualizacaoDiscreta } from './components/BannerAtualizacaoDiscreta';
import { ModalAtualizacao, ReleaseInfo } from './components/ModalAtualizacao';
import { CheckCircle2, Shield, X } from 'lucide-react';
import {
  checarAtualizacaoAuto,
  adiarAvisoAtualizacao,
  consumirConfirmacaoAtualizacao,
  ResultadoChecagemAtualizacao,
} from './utils/autoUpdater';
import {
  deveMostrarLembreteCopia,
  marcarLembreteCopiaVisto,
} from './utils/copiaSeguranca';
import { ModalPagarParcela } from './components/ModalPagarParcela';
import { ModalEditarConta } from './components/ModalEditarConta';
import { ModalEditarParcela } from './components/ModalEditarParcela';
import { ModalConfirmarExclusao } from './components/ModalConfirmarExclusao';
import { SnackbarDesfazer } from './components/SnackbarDesfazer';
import { ModalDetalhesConta } from './components/ModalDetalhesConta';
import { ModalConfirmacao } from './components/ModalConfirmacao';
import { SplashScreen } from './components/SplashScreen';
import { ModalLembretesHoje } from './components/ModalLembretesHoje';
import { ModalReceita } from './components/ModalReceita';
import { TelaBloqueioSenha } from './components/TelaBloqueioSenha';
import { isSenhaAtiva } from './utils/senhaAcesso';

import {
  Categoria,
  Conta,
  Parcela,
  ParcelamentoItem,
  DashboardMetrics,
  Receita,
} from './types';
import {
  listarCategorias,
  criarCategoria,
  atualizarCategoria,
  excluirCategoria,
  criarConta,
  atualizarConta,
  excluirConta,
  listarParcelas,
  marcarParcelaComoPaga,
  desfazerPagamentoParcela,
  listarParcelamentos,
  obterMetricasDashboard,
  NovaContaInput,
  editarParcelaEConta,
  excluirParcelaIndividual,
  excluirContaInteiraTransacao,
  restaurarExclusao,
  EditarParcelaInput,
  DadosRestauracaoExclusao,
  registrarNotificacaoEnviadaNoBanco,
  verificarERepararParcelas,
  recalcularTotaisContas,
  listarReceitas,
  criarReceita,
  atualizarReceita,
  alternarStatusReceita,
  excluirReceita,
  NovaReceitaInput,
  EditarReceitaInput,
} from './db/repository';
import { getMesAnoAtual, getHojeString, dispararConfetes } from './utils/formatters';
import {
  obterParcelasLembreteHoje,
  reagendarNotificacoes,
  cancelarNotificacoesParcela,
  verificarNotificacaoResumoAtrasadas,
  inicializarOuvinteNotificacoes,
  definirLembrete,
} from './utils/lembretes';
import { executarCopiaAutomaticaSemanalSeNecessario } from './utils/copiaAutomatica';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';

export default function App() {
  // Modo Escuro (segue o sistema por padrão, com opção manual)
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('contas_dark_mode');
    if (saved !== null) {
      return saved === 'true';
    }
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return false;
  });

  useEffect(() => {
    localStorage.setItem('contas_dark_mode', String(darkMode));
    if (darkMode) {
      document.documentElement.classList.add('dark');
      document.body.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
      document.body.classList.remove('dark');
    }
  }, [darkMode]);

  // Aba selecionada na barra inferior: 'inicio' | 'graficos' | 'parcelas' | 'categorias' | 'ajustes'
  const [abaAtiva, setAbaAtiva] = useState<string>('inicio');
  const [mesSelecionado, setMesSelecionado] = useState<string>(getMesAnoAtual());

  // Splash Screen de Inicialização e bloqueio por senha
  const [splashConcluida, setSplashConcluida] = useState<boolean>(false);
  const [bloqueadoPorSenha, setBloqueadoPorSenha] = useState<boolean>(() => isSenhaAtiva());

  // Dados do SQLite
  const [carregando, setCarregando] = useState<boolean>(true);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [parcelas, setParcelas] = useState<Parcela[]>([]);
  const [receitas, setReceitas] = useState<Receita[]>([]);
  const [parcelamentos, setParcelamentos] = useState<ParcelamentoItem[]>([]);
  const [metricas, setMetricas] = useState<DashboardMetrics | null>(null);

  // Modais com chaves de renovação de estado (Item 2)
  const [modalNovaContaKey, setModalNovaContaKey] = useState(0);
  const [modalNovaContaAberto, setModalNovaContaAberto] = useState(false);
  const abrirNovaConta = useCallback(() => {
    setModalNovaContaKey((k) => k + 1);
    setModalNovaContaAberto(true);
  }, []);
  const [modalReceitaAberto, setModalReceitaAberto] = useState(false);
  const [receitaEmEdicao, setReceitaEmEdicao] = useState<Receita | null>(null);
  const [exclusaoReceitaPendente, setExclusaoReceitaPendente] = useState<Receita | null>(null);
  const abrirNovaReceita = useCallback(() => {
    setReceitaEmEdicao(null);
    setModalReceitaAberto(true);
  }, []);
  const [modalPorquinhoAberto, setModalPorquinhoAberto] = useState(false);
  const [parcelaEmPagamento, setParcelaEmPagamento] = useState<Parcela | null>(null);
  const [contaEmEdicao, setContaEmEdicao] = useState<Conta | null>(null);
  const [parcelaEmEdicao, setParcelaEmEdicao] = useState<Parcela | null>(null);
  const [parcelaEmExclusao, setParcelaEmExclusao] = useState<Parcela | null>(null);
  const [dadosDesfazer, setDadosDesfazer] = useState<DadosRestauracaoExclusao | null>(null);
  const [snackbarDesfazerAberto, setSnackbarDesfazerAberto] = useState(false);
  const [detalhesContaParcelas, setDetalhesContaParcelas] = useState<Parcela[] | null>(null);
  const [exclusaoPendente, setExclusaoPendente] = useState<{ contaId: number; descricao: string } | null>(null);
  const [modalLembretesHojeAberto, setModalLembretesHojeAberto] = useState(false);
  const [parcelasLembreteHoje, setParcelasLembreteHoje] = useState<Parcela[]>([]);
  const lembretesAberturaExibidosRef = React.useRef(false);

  // Checagem automática e não-bloqueante de atualizações
  const [avisoAtualizacao, setAvisoAtualizacao] = useState<ResultadoChecagemAtualizacao | null>(null);
  const [modalAtualizacaoAberto, setModalAtualizacaoAberto] = useState(false);
  const [iniciarAtualizacaoAuto, setIniciarAtualizacaoAuto] = useState(false);
  const [releaseAtualizacao, setReleaseAtualizacao] = useState<ReleaseInfo | null>(null);
  const [versaoAtualizadaConfirmada, setVersaoAtualizadaConfirmada] = useState<string | null>(null);
  const confirmacaoAtualizacaoChecadaRef = React.useRef(false);
  const checagemAutoExecutadaRef = React.useRef(false);
  const [lembreteCopiaVisivel, setLembreteCopiaVisivel] = useState(false);
  const lembreteCopiaChecadoRef = React.useRef(false);

  const carregarParcelamentos = useCallback(async () => {
    try {
      const parts = await listarParcelamentos();
      setParcelamentos(parts);
    } catch (error) {
      console.error('Erro ao consultar parcelamentos:', error);
    }
  }, []);

  const carregarDados = useCallback(async (atualizarParcelamentos = false) => {
    try {
      setCarregando(true);
      const [cats, parcs, recs, mets, parts] = await Promise.all([
        listarCategorias(),
        listarParcelas({ mesAno: mesSelecionado, ordenacao: 'vencimento_asc' }),
        listarReceitas(mesSelecionado),
        obterMetricasDashboard(mesSelecionado),
        atualizarParcelamentos || abaAtiva === 'parcelas' ? listarParcelamentos() : Promise.resolve(null),
      ]);

      setCategorias(cats);
      setParcelas(parcs);
      setReceitas(recs);
      setMetricas(mets);
      if (parts) {
        setParcelamentos(parts);
      }
    } catch (error) {
      console.error('Erro ao consultar banco SQLite:', error);
    } finally {
      setCarregando(false);
    }
  }, [mesSelecionado, abaAtiva]);

  useEffect(() => {
    carregarDados();
  }, [carregarDados]);

  // Ouvinte de toque na notificação: abre o app na tela Início, no mês da parcela (Item 7)
  useEffect(() => {
    const removerOuvinte = inicializarOuvinteNotificacoes((mesAno) => {
      setMesSelecionado(mesAno);
      setAbaAtiva('inicio');
    });
    return () => {
      removerOuvinte();
    };
  }, []);

  // Confirmação adicional de prontidão e limpeza de marcadores de falha
  useEffect(() => {
    if (splashConcluida && !carregando && metricas !== null) {
      try {
        localStorage.setItem('init_falhas', '0');
        localStorage.removeItem('ultima_atualizacao_falhou');
      } catch (err) {
        console.warn('Aviso ao zerar init_falhas no localStorage:', err);
      }

      try {
        if (Capacitor.isPluginAvailable('CapacitorUpdater')) {
          CapacitorUpdater.notifyAppReady().catch((err) => {
            console.warn('CapacitorUpdater.notifyAppReady aviso no App:', err);
          });
        }
      } catch (err) {
        console.warn('CapacitorUpdater.notifyAppReady erro:', err);
      }
    }
  }, [splashConcluida, carregando, metricas]);

  // Confirmação discreta quando o app abre logo após uma atualização
  useEffect(() => {
    if (!splashConcluida || bloqueadoPorSenha || confirmacaoAtualizacaoChecadaRef.current) return;
    confirmacaoAtualizacaoChecadaRef.current = true;
    const versaoConfirmada = consumirConfirmacaoAtualizacao(__APP_VERSION__);
    if (versaoConfirmada) {
      setVersaoAtualizadaConfirmada(versaoConfirmada);
    }
  }, [splashConcluida, bloqueadoPorSenha]);

  // Checagem automática e não-bloqueante de atualizações ao abrir o aplicativo
  useEffect(() => {
    if (!splashConcluida || bloqueadoPorSenha || checagemAutoExecutadaRef.current) return;

    let cancelado = false;
    const timer = setTimeout(async () => {
      checagemAutoExecutadaRef.current = true;
      try {
        const resAtualizacao = await checarAtualizacaoAuto({
          versaoAtual: __APP_VERSION__,
          nativeBuildAtual: __NATIVE_BUILD__,
        });
        if (!cancelado && resAtualizacao && resAtualizacao.temAtualizacao) {
          setAvisoAtualizacao(resAtualizacao);
          setReleaseAtualizacao(resAtualizacao.release);
        }
      } catch (errAtualizacao) {
        console.warn('Checagem automática de atualização ignorada silenciosamente:', errAtualizacao);
      }
    }, 300);

    return () => {
      cancelado = true;
      clearTimeout(timer);
    };
  }, [splashConcluida, bloqueadoPorSenha]);

  // Lembrete discreto de cópia de segurança (no máximo uma vez por mês)
  useEffect(() => {
    if (!splashConcluida || bloqueadoPorSenha || lembreteCopiaChecadoRef.current) return;
    lembreteCopiaChecadoRef.current = true;
    if (deveMostrarLembreteCopia()) {
      setLembreteCopiaVisivel(true);
      marcarLembreteCopiaVisto();
    }
  }, [splashConcluida, bloqueadoPorSenha]);

  useEffect(() => {
    if (!versaoAtualizadaConfirmada) return;
    const timer = setTimeout(() => {
      setVersaoAtualizadaConfirmada(null);
    }, 6500);
    return () => clearTimeout(timer);
  }, [versaoAtualizadaConfirmada]);

  // Reagendamento ao voltar do segundo plano (appStateChange) ou tela visível
  useEffect(() => {
    let handleListener: any = null;
    let ultimoDisparoMs = 0;

    const aoRetomarApp = () => {
      const agora = Date.now();
      if (agora - ultimoDisparoMs < 400) return;
      ultimoDisparoMs = agora;

      try {
        window.dispatchEvent(new CustomEvent('em-dia-app-retomado'));
      } catch {}

      reagendarNotificacoes().catch((err) => console.error('Erro ao reagendar ao retomar app:', err));
    };

    try {
      if (Capacitor.isPluginAvailable('App')) {
        CapApp.addListener('appStateChange', (state) => {
          if (state.isActive) {
            aoRetomarApp();
          }
        }).then((h) => {
          handleListener = h;
        }).catch((err) => console.error('Erro ao registrar listener appStateChange:', err));
      }
    } catch (err) {
      console.error('Erro na checagem do plugin App:', err);
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        aoRetomarApp();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      if (handleListener?.remove) handleListener.remove();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Tarefas opcionais (reparar parcelas, recalcular totais, reagendar notificações, resumo de atrasadas)
  // rodam DEPOIS da primeira tela, em segundo plano, cada uma com try/catch e console.error (Item 4)
  useEffect(() => {
    if (!splashConcluida || bloqueadoPorSenha) return;

    const timer = setTimeout(async () => {
      // 1. Recalcular totais de contas
      try {
        const resumoTotais = await recalcularTotaisContas();
        if (resumoTotais.contasCorrigidas > 0) {
          await carregarDados(true).catch((e) => console.error('Erro ao recarregar dados pós-recalculo:', e));
        }
      } catch (err) {
        console.error('Erro em segundo plano ao recalcular totais:', err);
      }

      // 2. Verificar e reparar parcelas
      try {
        const resumoReparacao = await verificarERepararParcelas();
        if (resumoReparacao.parcelasGeradas > 0) {
          await carregarDados(true).catch((e) => console.error('Erro ao recarregar dados pós-reparação:', e));
        }
      } catch (err) {
        console.error('Erro em segundo plano ao reparar parcelas:', err);
      }

      // 3. Cópia automática semanal do banco de dados
      try {
        await executarCopiaAutomaticaSemanalSeNecessario();
      } catch (err) {
        console.error('Erro em segundo plano na cópia automática semanal:', err);
      }

      // 4. Lembretes e reagendamento de notificações
      try {
        if (!lembretesAberturaExibidosRef.current) {
          lembretesAberturaExibidosRef.current = true;
          const todasParcelas = await listarParcelas({ status: 'todos', mesAno: 'todos' });
          const todasNaoPagas = todasParcelas.filter((p) => p.status !== 'pago');
          await reagendarNotificacoes(todasNaoPagas, { solicitarPermissaoSePrompt: true }).catch((err) => {
            console.error('Erro em segundo plano ao reagendar notificações:', err);
          });
          await verificarNotificacaoResumoAtrasadas(todasNaoPagas).catch((err) => {
            console.error('Erro em segundo plano ao verificar resumo de atrasadas:', err);
          });

          const lembretes = obterParcelasLembreteHoje(todasNaoPagas);
          if (lembretes.length > 0) {
            setParcelasLembreteHoje(lembretes);
            setModalLembretesHojeAberto(true);
          }
        }
      } catch (err) {
        console.error('Erro em segundo plano ao listar parcelas para lembretes:', err);
      }
    }, 600);

    return () => clearTimeout(timer);
  }, [splashConcluida, bloqueadoPorSenha, carregarDados]);

  useEffect(() => {
    if (abaAtiva === 'parcelas') {
      carregarParcelamentos();
    }
  }, [abaAtiva, carregarParcelamentos]);

  // Ações de Pagamento (Item 6: cancela as notificações da parcela ao marcar como paga e reagenda)
  const handlePagarParcelaRapido = async (parcela: Parcela) => {
    // Se for pagamento direto pelo círculo, quita na data de hoje e dispara confete
    const hoje = getHojeString();
    await marcarParcelaComoPaga(parcela.id, hoje, parcela.valor);
    dispararConfetes();
    await cancelarNotificacoesParcela(parcela.id);
    await reagendarNotificacoes();
    await carregarDados();
  };

  const handlePagarParcelaLembrete = async (parcela: Parcela) => {
    const hoje = getHojeString();
    await marcarParcelaComoPaga(parcela.id, hoje, parcela.valor);
    dispararConfetes();
    await cancelarNotificacoesParcela(parcela.id);
    await reagendarNotificacoes();
    await carregarDados();
    setParcelasLembreteHoje((prev) => prev.filter((p) => p.id !== parcela.id));
  };

  const handleConfirmarModalPagamento = async (parcelaId: number, dataPagamento: string, valorPago: number) => {
    await marcarParcelaComoPaga(parcelaId, dataPagamento, valorPago);
    await cancelarNotificacoesParcela(parcelaId);
    await reagendarNotificacoes();
    await carregarDados();
    if (detalhesContaParcelas) {
      const todas = await listarParcelas({ ordenacao: 'vencimento_asc' });
      setDetalhesContaParcelas(todas.filter((p) => p.conta_id === detalhesContaParcelas[0]?.conta_id));
    }
  };

  const handleDesfazerPagamento = async (parcelaId: number) => {
    await desfazerPagamentoParcela(parcelaId);
    await reagendarNotificacoes();
    await carregarDados();
    if (detalhesContaParcelas) {
      const todas = await listarParcelas({ ordenacao: 'vencimento_asc' });
      setDetalhesContaParcelas(todas.filter((p) => p.conta_id === detalhesContaParcelas[0]?.conta_id));
    }
  };

  const handleSalvarNovaConta = async (input: NovaContaInput): Promise<number> => {
    const id = await criarConta(input);
    await carregarDados(true);
    await reagendarNotificacoes();
    return id;
  };

  const handleVerDetalhesConta = async (contaId: number) => {
    const todas = await listarParcelas({ ordenacao: 'vencimento_asc' });
    const parcelasConta = todas.filter((p) => p.conta_id === contaId);
    if (!parcelasConta.length) return;

    // Detalhamento de parcelas é EXCLUSIVO para contas parceladas (não abre para recorrentes nem únicas)
    if (parcelasConta[0].tipo_conta !== 'parcelada') {
      return;
    }

    setDetalhesContaParcelas(parcelasConta);
  };

  const handleEditarConta = (contaId: number) => {
    const parc = parcelas.find((p) => p.conta_id === contaId);
    if (parc) {
      setContaEmEdicao({
        id: parc.conta_id,
        descricao: parc.conta_descricao || '',
        categoria_id: parc.categoria_id || 1,
        forma_pagamento: parc.forma_pagamento || '',
        observacoes: parc.observacoes || '',
        valor_total: parc.valor,
        tipo: parc.tipo_conta || 'unica',
        data_criacao: '',
      });
    }
  };

  const handleSalvarEdicaoConta = async (
    contaId: number,
    dados: { descricao: string; categoria_id: number; forma_pagamento: string; observacoes?: string }
  ) => {
    await atualizarConta(contaId, dados);
    await reagendarNotificacoes();
    await carregarDados();
  };

  const handleConfirmarExclusao = async () => {
    if (!exclusaoPendente) return;
    const contaIdExcluida = exclusaoPendente.contaId;
    await excluirConta(contaIdExcluida);
    definirLembrete(contaIdExcluida, false);
    setExclusaoPendente(null);
    if (detalhesContaParcelas && detalhesContaParcelas[0]?.conta_id === contaIdExcluida) {
      setDetalhesContaParcelas(null);
    }
    await reagendarNotificacoes();
    await carregarDados();
  };

  // Ações de Edição e Exclusão Swipe/Menu de Parcelas
  const handleEditarParcela = (parcela: Parcela) => {
    setParcelaEmEdicao(parcela);
  };

  const handleSalvarEdicaoParcela = async (dados: EditarParcelaInput) => {
    await editarParcelaEConta(dados);
    await reagendarNotificacoes();
    await carregarDados(true);
    if (detalhesContaParcelas) {
      const todas = await listarParcelas({ ordenacao: 'vencimento_asc' });
      setDetalhesContaParcelas(todas.filter((p) => p.conta_id === detalhesContaParcelas[0]?.conta_id));
    }
  };

  const handleAbrirExclusaoParcela = (parcela: Parcela) => {
    setParcelaEmExclusao(parcela);
  };

  const handleConfirmarExclusaoParcela = async (tipo: 'parcela' | 'conta') => {
    if (!parcelaEmExclusao) return;
    let dadosRestauracao: DadosRestauracaoExclusao;
    if (tipo === 'parcela') {
      dadosRestauracao = await excluirParcelaIndividual(parcelaEmExclusao.id);
    } else {
      dadosRestauracao = await excluirContaInteiraTransacao(parcelaEmExclusao.conta_id);
      definirLembrete(parcelaEmExclusao.conta_id, false);
    }
    setDadosDesfazer(dadosRestauracao);
    setSnackbarDesfazerAberto(true);
    setParcelaEmExclusao(null);
    await reagendarNotificacoes();
    await carregarDados();
  };

  const handleDesfazerExclusao = async () => {
    if (!dadosDesfazer) return;
    try {
      await restaurarExclusao(dadosDesfazer);
      setDadosDesfazer(null);
      setSnackbarDesfazerAberto(false);
      await reagendarNotificacoes();
      await carregarDados();
    } catch (err) {
      console.error('Erro ao desfazer exclusão:', err);
    }
  };

  const handleSalvarNovaReceita = async (input: NovaReceitaInput): Promise<number> => {
    const id = await criarReceita(input);
    await carregarDados();
    return id;
  };

  const handleSalvarEdicaoReceita = async (input: EditarReceitaInput): Promise<void> => {
    await atualizarReceita(input);
    await carregarDados();
  };

  const handleConfirmarExclusaoReceita = async (): Promise<void> => {
    if (!exclusaoReceitaPendente) return;
    await excluirReceita(exclusaoReceitaPendente.id);
    setExclusaoReceitaPendente(null);
    await carregarDados();
  };

  const handleAlternarStatusReceita = async (rec: Receita): Promise<void> => {
    await alternarStatusReceita(rec.id);
    await carregarDados();
  };

  const totalContas = React.useMemo(() => {
    return new Set(parcelas.map((p) => p.conta_id)).size;
  }, [parcelas]);

  if (!splashConcluida) {
    return (
      <SplashScreen
        onPronto={() => {
          setBloqueadoPorSenha(isSenhaAtiva());
          setSplashConcluida(true);
          carregarDados();
        }}
      />
    );
  }

  if (bloqueadoPorSenha) {
    return (
      <TelaBloqueioSenha
        onDesbloquear={() => {
          setBloqueadoPorSenha(false);
        }}
      />
    );
  }

  return (
    <>
      <div
        className={`min-h-screen ${
          darkMode ? 'dark bg-slate-950 text-slate-100' : 'bg-slate-100 text-slate-900'
        } flex flex-col justify-center items-center p-0 sm:py-6 transition-colors selection:bg-blue-600 selection:text-white`}
      >
      {/* Container estilo aplicativo móvel */}
      <div
        className={`w-full max-w-md min-h-screen sm:min-h-[820px] ${
          darkMode ? 'bg-slate-950 border-slate-800' : 'bg-slate-50 border-slate-200/80'
        } sm:rounded-[36px] shadow-2xl border flex flex-col overflow-hidden relative transition-colors`}
      >
        {/* Barra Superior Simples */}
        <TopAppBar
          darkMode={darkMode}
          setDarkMode={setDarkMode}
          onNovaConta={abrirNovaConta}
        />

        {/* Conteúdo Dinâmico das Abas */}
        <main
          className="flex-1 p-4 overflow-y-auto"
          style={{
            paddingBottom: 'calc(64px + max(env(safe-area-inset-bottom, 0px), var(--safe-area-inset-bottom, 0px), 12px) + 16px)',
          }}
        >
          {abaAtiva === 'inicio' && (
            <>
              {versaoAtualizadaConfirmada && (
                <div
                  data-testid="confirmacao-atualizacao"
                  className="mb-3 px-3.5 py-2.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2.5 animate-in fade-in slide-in-from-top-2 duration-300"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                    <p className="text-xs font-semibold truncate">
                      Aplicativo atualizado para{' '}
                      <span className="font-mono font-bold">v{versaoAtualizadaConfirmada}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setVersaoAtualizadaConfirmada(null)}
                    aria-label="Fechar aviso"
                    className="p-1 rounded-lg text-emerald-700/70 dark:text-emerald-300/70 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors cursor-pointer flex-shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              {avisoAtualizacao && (
                <BannerAtualizacaoDiscreta
                  resultado={avisoAtualizacao}
                  onAtualizar={() => {
                    setReleaseAtualizacao(avisoAtualizacao.release);
                    setIniciarAtualizacaoAuto(!avisoAtualizacao.exigeNovoApk);
                    setModalAtualizacaoAberto(true);
                  }}
                  onDepois={() => {
                    adiarAvisoAtualizacao(avisoAtualizacao.versao);
                    setAvisoAtualizacao(null);
                  }}
                />
              )}
              {lembreteCopiaVisivel && !avisoAtualizacao && !versaoAtualizadaConfirmada && (
                <div
                  data-testid="lembrete-copia-mensal"
                  className="mb-3 px-3.5 py-2.5 rounded-2xl bg-slate-100/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Shield className="w-4 h-4 text-slate-500 dark:text-slate-400 flex-shrink-0" />
                    <p className="text-[11px] font-medium leading-snug">
                      Que tal fazer uma cópia de segurança?
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setLembreteCopiaVisivel(false);
                        setAbaAtiva('ajustes');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 dark:bg-slate-700 hover:bg-slate-900 dark:hover:bg-slate-600 text-white text-[11px] font-bold transition-colors cursor-pointer"
                    >
                      Fazer cópia
                    </button>
                    <button
                      type="button"
                      onClick={() => setLembreteCopiaVisivel(false)}
                      aria-label="Fechar lembrete de cópia"
                      className="p-1 rounded-lg text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
              <ListaMinhasDespesas
                parcelas={parcelas}
                receitas={receitas}
                metrics={metricas}
                mesSelecionado={mesSelecionado}
                setMesSelecionado={setMesSelecionado}
                onPagarParcela={handlePagarParcelaRapido}
                onDesfazerPagamento={handleDesfazerPagamento}
                onNovaConta={abrirNovaConta}
                onNovaReceita={abrirNovaReceita}
                onAlternarStatusReceita={handleAlternarStatusReceita}
                onEditarReceita={(rec) => {
                  setReceitaEmEdicao(rec);
                  setModalReceitaAberto(true);
                }}
                onExcluirReceita={(rec) => setExclusaoReceitaPendente(rec)}
                onVerDetalhes={handleVerDetalhesConta}
                onEditarParcela={handleEditarParcela}
                onExcluirParcela={handleAbrirExclusaoParcela}
                carregando={carregando}
              />
            </>
          )}

          {abaAtiva === 'graficos' && (
            <GraficosSimplesView
              metrics={metricas}
              mesSelecionado={mesSelecionado}
              setMesSelecionado={setMesSelecionado}
              carregando={carregando}
            />
          )}

          {abaAtiva === 'parcelas' && (
            <div className="space-y-4 pb-20">
              <h3 className="font-extrabold text-base text-slate-900 dark:text-white">
                Contas Parceladas & Financiamentos
              </h3>
              <ParcelamentosView
                itens={parcelamentos}
                onPagarParcela={(p) => setParcelaEmPagamento(p)}
                onDesfazerPagamento={handleDesfazerPagamento}
                onNovaConta={abrirNovaConta}
                carregando={carregando}
              />
            </div>
          )}

          {abaAtiva === 'categorias' && (
            <CategoriasSimplesView
              categorias={categorias}
              onCriarCategoria={async (n, c) => {
                await criarCategoria(n, c);
                await carregarDados();
              }}
              onAtualizarCategoria={async (id, n, c) => {
                await atualizarCategoria(id, n, c);
                await carregarDados();
              }}
              onExcluirCategoria={async (id) => {
                const res = await excluirCategoria(id);
                if (res.success) await carregarDados();
                return res;
              }}
              carregando={carregando}
            />
          )}

          {abaAtiva === 'ajustes' && (
            <div className="space-y-4 pb-20">
              <h3 className="font-extrabold text-base text-slate-900 dark:text-white">
                Configurações & Backup SQLite
              </h3>
              <ConfiguracoesView
                darkMode={darkMode}
                setDarkMode={setDarkMode}
                onDadosModificados={carregarDados}
                totalContas={totalContas}
                totalParcelas={parcelas.length}
                totalCategorias={categorias.length}
                onCriarPorquinho={() => setModalPorquinhoAberto(true)}
                onAbrirLembretesHoje={() => {
                  listarParcelas({ status: 'todos', mesAno: 'todos' }).then((todas) => {
                    const naoPagas = todas.filter((p) => p.status !== 'pago');
                    const lembretes = obterParcelasLembreteHoje(naoPagas);
                    setParcelasLembreteHoje(lembretes);
                    setModalLembretesHojeAberto(true);
                  });
                }}
                onAtualizacaoEncontrada={(res) => {
                  setAvisoAtualizacao(res);
                  setReleaseAtualizacao(res.release);
                }}
                onAdiarAtualizacao={(versao) => {
                  adiarAvisoAtualizacao(versao);
                  setAvisoAtualizacao(null);
                }}
                onBloquearAgora={() => {
                  if (isSenhaAtiva()) {
                    setBloqueadoPorSenha(true);
                  }
                }}
                onCopiaRealizada={() => {
                  setLembreteCopiaVisivel(false);
                }}
              />
            </div>
          )}
        </main>

        {/* Barra de Navegação Inferior (Fixa no rodapé do container) */}
        <BottomNavigation
          abaAtiva={abaAtiva}
          setAbaAtiva={setAbaAtiva}
          qtdAtrasadas={metricas?.qtdAtrasadas || 0}
          onNovaConta={abrirNovaConta}
          temAtualizacao={avisoAtualizacao !== null}
          ocultar={
            modalNovaContaAberto ||
            modalReceitaAberto ||
            modalPorquinhoAberto ||
            modalAtualizacaoAberto ||
            parcelaEmPagamento !== null ||
            contaEmEdicao !== null ||
            parcelaEmEdicao !== null ||
            parcelaEmExclusao !== null ||
            detalhesContaParcelas !== null ||
            exclusaoPendente !== null ||
            exclusaoReceitaPendente !== null
          }
        />

        {/* Modais */}
        {modalNovaContaAberto && (
          <ModalNovaConta
            key={`nova-conta-${modalNovaContaKey}`}
            aberto={modalNovaContaAberto}
            onFechar={() => setModalNovaContaAberto(false)}
            categorias={categorias}
            onSalvar={handleSalvarNovaConta}
          />
        )}

        <ModalCriarPorquinho
          aberto={modalPorquinhoAberto}
          onFechar={() => setModalPorquinhoAberto(false)}
          categorias={categorias}
          onSalvar={handleSalvarNovaConta}
        />

        <ModalPagarParcela
          parcela={parcelaEmPagamento}
          onFechar={() => setParcelaEmPagamento(null)}
          onConfirmar={handleConfirmarModalPagamento}
        />

        <ModalEditarConta
          aberto={contaEmEdicao !== null}
          onFechar={() => setContaEmEdicao(null)}
          conta={contaEmEdicao}
          categorias={categorias}
          onSalvar={handleSalvarEdicaoConta}
        />

        {parcelaEmEdicao && (
          <ModalEditarParcela
            key={`editar-parcela-${parcelaEmEdicao.id}`}
            aberto={parcelaEmEdicao !== null}
            onFechar={() => setParcelaEmEdicao(null)}
            parcela={parcelaEmEdicao}
            categorias={categorias}
            onSalvar={handleSalvarEdicaoParcela}
          />
        )}

        <ModalConfirmarExclusao
          aberto={parcelaEmExclusao !== null}
          onFechar={() => setParcelaEmExclusao(null)}
          parcela={parcelaEmExclusao}
          onConfirmar={handleConfirmarExclusaoParcela}
        />

        {modalAtualizacaoAberto && releaseAtualizacao && (
          <ModalAtualizacao
            aberto={modalAtualizacaoAberto}
            onFechar={() => {
              setModalAtualizacaoAberto(false);
              setIniciarAtualizacaoAuto(false);
            }}
            onAdiar={() => {
              const v = releaseAtualizacao.version || releaseAtualizacao.tag_name || '';
              if (v) adiarAvisoAtualizacao(v);
              setModalAtualizacaoAberto(false);
              setIniciarAtualizacaoAuto(false);
              setAvisoAtualizacao(null);
            }}
            iniciarAutomaticamente={iniciarAtualizacaoAuto}
            release={releaseAtualizacao}
            versaoAtual={__APP_VERSION__}
          />
        )}

        <SnackbarDesfazer
          visivel={snackbarDesfazerAberto}
          mensagem="Excluído."
          onDesfazer={handleDesfazerExclusao}
          onFechar={() => setSnackbarDesfazerAberto(false)}
          duracaoMs={5000}
        />

        <ModalDetalhesConta
          aberto={detalhesContaParcelas !== null}
          onFechar={() => setDetalhesContaParcelas(null)}
          parcelas={detalhesContaParcelas || []}
          onPagarParcela={handlePagarParcelaRapido}
          onDesfazerPagamento={handleDesfazerPagamento}
        />

        <ModalConfirmacao
          aberto={exclusaoPendente !== null}
          titulo="Excluir Conta"
          mensagem={`Deseja excluir "${exclusaoPendente?.descricao}" e suas parcelas do SQLite?`}
          textoConfirmar="Sim, Excluir"
          textoCancelar="Cancelar"
          perigo={true}
          onConfirmar={handleConfirmarExclusao}
          onCancelar={() => setExclusaoPendente(null)}
        />

        <ModalReceita
          aberto={modalReceitaAberto}
          onFechar={() => {
            setModalReceitaAberto(false);
            setReceitaEmEdicao(null);
          }}
          receita={receitaEmEdicao}
          onSalvarNova={handleSalvarNovaReceita}
          onSalvarEdicao={handleSalvarEdicaoReceita}
        />

        <ModalConfirmacao
          aberto={exclusaoReceitaPendente !== null}
          titulo="Excluir Receita"
          mensagem={`Deseja excluir a receita "${exclusaoReceitaPendente?.descricao}"?`}
          textoConfirmar="Sim, Excluir"
          textoCancelar="Cancelar"
          perigo={true}
          onConfirmar={handleConfirmarExclusaoReceita}
          onCancelar={() => setExclusaoReceitaPendente(null)}
        />
      </div>
    </div>
    </>
  );
}
