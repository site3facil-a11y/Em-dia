import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Check,
  AlertCircle,
  Plus,
  Sparkles,
  Pencil,
  Trash2,
  Bell,
  ArrowDownLeft,
} from 'lucide-react';
import { Parcela, DashboardMetrics, Receita } from '../types';
import { formatarMoeda, formatarData, formatarMesAno } from '../utils/formatters';
import { BarraProgressoVencimento } from './BarraProgressoVencimento';
import {
  obterContasComLembrete,
  temLembrete,
  definirLembrete,
  ativarLembreteConta,
  reagendarNotificacoes,
} from '../utils/lembretes';

interface ListaMinhasDespesasProps {
  parcelas: Parcela[];
  receitas: Receita[];
  metrics: DashboardMetrics | null;
  mesSelecionado: string;
  setMesSelecionado: (mes: string) => void;
  onPagarParcela: (parcela: Parcela) => void;
  onDesfazerPagamento: (parcelaId: number) => void;
  onNovaConta: () => void;
  onNovaReceita: () => void;
  onAlternarStatusReceita?: (receita: Receita) => void;
  onEditarReceita: (receita: Receita) => void;
  onExcluirReceita: (receita: Receita) => void;
  onVerDetalhes: (contaId: number) => void;
  onEditarParcela: (parcela: Parcela) => void;
  onExcluirParcela: (parcela: Parcela) => void;
  carregando: boolean;
}

interface ItemDespesaSwipeableProps {
  parcela: Parcela;
  estaAberto: boolean;
  onAbrir: () => void;
  onFechar: () => void;
  onEditar: (p: Parcela) => void;
  onExcluir: (p: Parcela) => void;
  onPagarParcela: (p: Parcela) => void;
  onDesfazerPagamento: (id: number) => void;
  onVerDetalhes: (contaId: number) => void;
  reducedMotion: boolean;
  vencimentoAnterior: string | null | undefined;
  temLembrete: boolean;
  onToggleLembrete: (contaId: number, descricao: string) => void;
}

const ItemDespesaSwipeable: React.FC<ItemDespesaSwipeableProps> = ({
  parcela: p,
  estaAberto,
  onAbrir,
  onFechar,
  onEditar,
  onExcluir,
  onPagarParcela,
  onDesfazerPagamento,
  onVerDetalhes,
  reducedMotion,
  vencimentoAnterior,
  temLembrete,
  onToggleLembrete,
}) => {
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const touchStartRef = React.useRef<{ x: number; y: number } | null>(null);
  const directionRef = React.useRef<'horizontal' | 'vertical' | null>(null);

  const isPago = p.status === 'pago';
  const isAtrasado = p.status === 'atrasado';
  // Um item só é Porquinho se for especificamente uma conta parcelada criada para meta/porquinho.
  // Contas recorrentes e contas únicas NUNCA são tratadas como Porquinho.
  const isEconomia =
    p.tipo_conta === 'parcelada' &&
    (Boolean(p.observacoes?.includes('Porquinho')) ||
      p.conta_descricao?.toLowerCase().includes('porquinho') ||
      p.conta_descricao?.toLowerCase() === 'economia');

  const ACTION_WIDTH = 140; // largura dos botões combinados (Editar + Excluir)
  const LOCK_THRESHOLD = 56; // ~40% da largura dos botões para travar aberto

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
    directionRef.current = null;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStartRef.current) return;
    const currentX = e.touches[0].clientX;
    const currentY = e.touches[0].clientY;
    const deltaX = currentX - touchStartRef.current.x;
    const deltaY = currentY - touchStartRef.current.y;

    if (!directionRef.current) {
      if (Math.abs(deltaY) > Math.abs(deltaX) && Math.abs(deltaY) > 6) {
        directionRef.current = 'vertical';
        return; // Permite rolagem vertical normal
      } else if (Math.abs(deltaX) > 6) {
        directionRef.current = 'horizontal';
      }
    }

    if (directionRef.current === 'horizontal') {
      const baseOffset = estaAberto ? -ACTION_WIDTH : 0;
      // Permite arrastar para a esquerda (valores negativos)
      const novoOffset = Math.min(0, Math.max(-ACTION_WIDTH - 20, baseOffset + deltaX));
      setDragOffset(novoOffset);
    }
  };

  const handleTouchEnd = () => {
    if (directionRef.current === 'horizontal' && dragOffset !== null) {
      // Se passou de 40% da largura dos botões, trava aberto; senão, fecha
      if (dragOffset <= -LOCK_THRESHOLD) {
        onAbrir();
      } else {
        onFechar();
      }
    }
    touchStartRef.current = null;
    directionRef.current = null;
    setDragOffset(null);
  };

  const currentTranslateX = dragOffset !== null ? dragOffset : estaAberto ? -ACTION_WIDTH : 0;

  return (
    <div data-swipe-card="true" className="relative rounded-2xl overflow-hidden select-none">
      {/* Botões Revelados ATRÁS do card (Editar azul sólido e Excluir vermelho sólido - visíveis APENAS quando aberto ou arrastando) */}
      <div
        className={`absolute right-0 top-0 bottom-0 w-[140px] flex z-0 rounded-2xl overflow-hidden transition-opacity duration-150 ${
          estaAberto || dragOffset !== null ? 'opacity-100 pointer-events-auto visible' : 'opacity-0 pointer-events-none invisible'
        }`}
      >
        {/* Botão Editar (Azul sólido e nítido) */}
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onEditar(p);
            onFechar();
          }}
          className="flex-1 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors select-none font-bold shadow-inner"
          title="Editar este pagamento"
        >
          <Pencil className="w-5 h-5 stroke-[2.5]" />
          <span className="text-xs font-bold text-white">Editar</span>
        </button>

        {/* Botão Excluir (Vermelho sólido e nítido) */}
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onExcluir(p);
            onFechar();
          }}
          className="flex-1 bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors select-none font-bold shadow-inner"
          title="Excluir este pagamento"
        >
          <Trash2 className="w-5 h-5 stroke-[2.5]" />
          <span className="text-xs font-bold text-white">Excluir</span>
        </button>
      </div>

      {/* Card da Frente (desliza para a esquerda, 100% opaco e sólido, sem transparência para não vazar os botões) */}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onClick={(e) => {
          e.stopPropagation();
          if (estaAberto) onFechar();
        }}
        style={{
          transform: `translateX(${currentTranslateX}px)`,
          transition:
            dragOffset !== null || reducedMotion ? 'none' : 'transform 200ms ease-out',
        }}
        className={`relative z-10 bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-4 border flex flex-col justify-between shadow-2xs hover:shadow-xs transition-colors ${
          isEconomia
            ? isPago
              ? 'border-emerald-300 dark:border-emerald-900 bg-white dark:bg-slate-900'
              : 'border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-slate-900'
            : isPago
            ? 'border-emerald-300/80 dark:border-emerald-950/80 bg-white dark:bg-slate-900'
            : isAtrasado
            ? 'border-rose-300 dark:border-rose-900/80 bg-white dark:bg-slate-900'
            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
        }`}
      >
        {/* Linha Superior */}
        <div className="flex items-center justify-between gap-2.5">
          {/* Lado Esquerdo: Check + Detalhes */}
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {/* Botão Circular de Quitar */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (estaAberto) {
                  onFechar();
                  return;
                }
                if (isPago) {
                  onDesfazerPagamento(p.id);
                } else {
                  onPagarParcela(p);
                }
              }}
              className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 transition-transform active:scale-90 cursor-pointer ${
                isPago
                  ? 'bg-emerald-500 text-white shadow-xs'
                  : isEconomia
                  ? 'border-2 border-emerald-400 text-emerald-500 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                  : isAtrasado
                  ? 'border-2 border-rose-400 text-rose-500 hover:bg-rose-50'
                  : 'border-2 border-slate-300 dark:border-slate-700 text-transparent hover:border-blue-600 hover:text-blue-600'
              }`}
              title={
                isPago
                  ? isEconomia
                    ? 'Clique para desmarcar economia'
                    : 'Clique para desmarcar como pago'
                  : isEconomia
                  ? 'Clique para confirmar valor guardado'
                  : 'Clique para marcar como pago'
              }
            >
              <Check className={`w-4 h-4 ${isPago ? 'stroke-[3]' : ''}`} />
            </button>

            {/* Informações da Conta */}
            <div
              onClick={(e) => {
                e.stopPropagation();
                if (estaAberto) {
                  onFechar();
                } else if (p.tipo_conta === 'parcelada') {
                  onVerDetalhes(p.conta_id);
                } else {
                  onAbrir();
                }
              }}
              className="cursor-pointer min-w-0 flex-1"
            >
              <div className="flex items-center gap-1.5 flex-wrap">
                <h4
                  className={`text-sm font-bold truncate ${
                    isPago
                      ? 'line-through text-slate-400 dark:text-slate-500'
                      : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {p.conta_descricao}
                </h4>
                {isEconomia && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 flex items-center gap-0.5">
                    🐷 Porquinho
                  </span>
                )}
                {temLembrete && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300/80 dark:border-amber-800 flex items-center gap-1 shadow-2xs">
                    <Bell className="w-2.5 h-2.5 fill-amber-500 stroke-amber-500" />
                    Lembrete
                  </span>
                )}
                {p.tipo_conta === 'parcelada' && p.total_parcelas > 1 && (
                  <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/50 dark:border-blue-900/50">
                    {p.numero_parcela}/{p.total_parcelas}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                <span>
                  {isEconomia ? 'Dia de guardar:' : 'Vence'}{' '}
                  {formatarData(p.data_vencimento)}
                </span>
                {p.forma_pagamento && p.forma_pagamento !== 'Geral' && (
                  <>
                    <span>•</span>
                    <span className="truncate">{p.forma_pagamento}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Lado Direito: Valor + Três Pontinhos */}
          <div className="flex items-center gap-2 flex-shrink-0">
            <div className="text-right">
              <span
                className={`font-mono font-extrabold text-sm block ${
                  isEconomia || isPago
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {isPago
                  ? `✓ ${formatarMoeda(p.valor_pago || p.valor)}`
                  : isEconomia
                  ? `💰 ${formatarMoeda(p.valor)}`
                  : `- ${formatarMoeda(p.valor)}`}
              </span>
              <span className="text-[10px] text-slate-400 font-medium block">
                {isPago
                  ? isEconomia
                    ? 'Guardado no cofre'
                    : 'Pago'
                  : isAtrasado
                  ? 'Em atraso'
                  : isEconomia
                  ? 'A guardar'
                  : 'A pagar'}
              </span>
            </div>

            {/* Botão de Lembrete Individual (Apenas para contas escolhidas) */}
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onToggleLembrete(p.conta_id, p.conta_descricao || 'Despesa');
              }}
              className={`p-1.5 rounded-xl transition-all cursor-pointer flex items-center justify-center ${
                temLembrete
                  ? 'text-amber-500 hover:text-amber-600 bg-amber-50 dark:bg-amber-950/60 border border-amber-200/80 dark:border-amber-900/60 shadow-2xs'
                  : 'text-slate-300 dark:text-slate-600 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title={
                temLembrete
                  ? '🔔 Lembrete ativo no vencimento (toque para desativar)'
                  : 'Toque para ativar lembrete no vencimento desta conta'
              }
              aria-label={temLembrete ? 'Desativar lembrete desta conta' : 'Ativar lembrete desta conta'}
            >
              <Bell
                className={`w-4 h-4 transition-transform active:scale-125 ${
                  temLembrete ? 'fill-amber-500 stroke-amber-500' : ''
                }`}
              />
            </button>

            {/* Seta > para abrir as opções de Editar e Excluir */}
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                if (estaAberto) onFechar();
                else onAbrir();
              }}
              className="p-1.5 -mr-1 rounded-xl text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-all cursor-pointer flex items-center justify-center"
              title={estaAberto ? 'Fechar opções' : 'Abrir opções (Editar / Excluir)'}
              aria-label="Abrir opções de editar e excluir"
            >
              <ChevronRight
                className={`w-5 h-5 transition-transform duration-200 stroke-[2.5] ${
                  estaAberto ? 'rotate-180 text-blue-600 dark:text-blue-400' : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Linha Inferior: Barra de Progresso do Vencimento */}
        <BarraProgressoVencimento
          parcela={p}
          vencimentoAnterior={vencimentoAnterior}
        />
      </div>
    </div>
  );
};

export const ListaMinhasDespesas: React.FC<ListaMinhasDespesasProps> = ({
  parcelas,
  receitas,
  metrics,
  mesSelecionado,
  setMesSelecionado,
  onPagarParcela,
  onDesfazerPagamento,
  onNovaConta,
  onNovaReceita,
  onAlternarStatusReceita,
  onEditarReceita,
  onExcluirReceita,
  onVerDetalhes,
  onEditarParcela,
  onExcluirParcela,
  carregando,
}) => {
  const [filtroStatus, setFiltroStatus] = useState<'todas' | 'pendente' | 'pago' | 'atrasado' | 'receitas'>('todas');
  const [cardAbertoId, setCardAbertoId] = useState<number | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [contasComLembrete, setContasComLembrete] = useState<Set<number>>(() => new Set(obterContasComLembrete()));
  const [toastLembrete, setToastLembrete] = useState<{ mensagem: string; alerta?: boolean } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const exibirToastLembrete = (mensagem: string, alerta = false) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToastLembrete({ mensagem, alerta });
    toastTimerRef.current = setTimeout(
      () => {
        setToastLembrete(null);
        toastTimerRef.current = null;
      },
      alerta ? 5500 : 3800
    );
  };

  useEffect(() => {
    const sincronizar = () => {
      setContasComLembrete(new Set(obterContasComLembrete()));
    };
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<{ mensagem?: string; alerta?: boolean }>).detail;
      if (detail?.mensagem) {
        exibirToastLembrete(detail.mensagem, Boolean(detail.alerta));
      }
    };
    window.addEventListener('em-dia-lembretes-alterados', sincronizar);
    window.addEventListener('storage', sincronizar);
    window.addEventListener('em-dia-toast-lembrete', onToast);
    return () => {
      window.removeEventListener('em-dia-lembretes-alterados', sincronizar);
      window.removeEventListener('storage', sincronizar);
      window.removeEventListener('em-dia-toast-lembrete', onToast);
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const handleToggleLembrete = async (contaId: number, descricao: string) => {
    const estavaAtivo = temLembrete(contaId);
    if (!estavaAtivo) {
      setContasComLembrete((prev) => new Set([...Array.from(prev), contaId]));
      try {
        const res = await ativarLembreteConta(contaId, descricao);
        setContasComLembrete(new Set(obterContasComLembrete()));
        exibirToastLembrete(
          res.mensagemUsuario,
          res.permissaoNegada || !res.alarmeExatoConcedido
        );
      } catch {
        setContasComLembrete(new Set(obterContasComLembrete()));
        exibirToastLembrete(`🔔 Lembrete ativado para "${descricao}"`, false);
      }
    } else {
      definirLembrete(contaId, false);
      setContasComLembrete(new Set(obterContasComLembrete()));
      reagendarNotificacoes().catch(() => {});
      exibirToastLembrete(`🔕 Lembrete desativado para "${descricao}".`, false);
    }
  };

  useEffect(() => {
    try {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      setReducedMotion(mq.matches);
      const listener = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
      mq.addEventListener?.('change', listener);
      return () => mq.removeEventListener?.('change', listener);
    } catch {}
  }, []);

  // Fecha qualquer card aberto ao clicar em qualquer lugar fora dos cards
  useEffect(() => {
    if (!cardAbertoId) return;
    const handleGlobalClick = (e: MouseEvent | TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-swipe-card]')) {
        return;
      }
      setCardAbertoId(null);
    };
    window.addEventListener('click', handleGlobalClick);
    window.addEventListener('touchend', handleGlobalClick);
    return () => {
      window.removeEventListener('click', handleGlobalClick);
      window.removeEventListener('touchend', handleGlobalClick);
    };
  }, [cardAbertoId]);

  // Referência para toque no seletor de mês (swipe de mês)
  const touchXRef = useRef<number | null>(null);

  const handleTouchStartMes = (e: React.TouchEvent) => {
    touchXRef.current = e.touches[0].clientX;
  };

  const handleTouchEndMes = (e: React.TouchEvent) => {
    if (touchXRef.current === null) return;
    const diff = e.changedTouches[0].clientX - touchXRef.current;
    touchXRef.current = null;
    if (Math.abs(diff) > 40) {
      if (diff > 0) {
        navegarMes(-1); // Swipe para a direita -> mês anterior
      } else {
        navegarMes(1); // Swipe para a esquerda -> próximo mês
      }
    }
  };

  // Navegação de mês
  const navegarMes = (direcao: number) => {
    const [ano, mes] = mesSelecionado.split('-').map(Number);
    const d = new Date(ano, mes - 1 + direcao, 1);
    const novoMesStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    setMesSelecionado(novoMesStr);
    setCardAbertoId(null);
  };

  // Filtragem das parcelas memoizada para evitar recalculos durante gestos de swipe
  const parcelasFiltradas = useMemo(() => {
    if (filtroStatus === 'todas') return parcelas;
    return parcelas.filter((p) => p.status === filtroStatus);
  }, [parcelas, filtroStatus]);

  // Mapeia vencimentos das parcelas para encontrar a parcela anterior da mesma conta
  const mapaVencimentoAnterior = useMemo(() => {
    const map = new Map<string, string>();
    parcelas.forEach((p) => {
      map.set(`${p.conta_id}-${p.numero_parcela}`, p.data_vencimento);
    });
    return map;
  }, [parcelas]);

  const atrasadasQtd = metrics?.qtdAtrasadas || 0;
  const vencendoHojeQtd = metrics?.qtdVencendoHoje || 0;

  return (
    <div className="space-y-4 pb-28">

      {/* LEMBRETE DE VENCIMENTO */}
      {(atrasadasQtd > 0 || vencendoHojeQtd > 0) && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-2xl p-3.5 flex items-center gap-3 text-xs text-amber-900 dark:text-amber-200 shadow-xs">
          <div className="w-8 h-8 rounded-full bg-amber-500 text-white flex items-center justify-center flex-shrink-0 animate-pulse">
            <AlertCircle className="w-4 h-4" />
          </div>
          <div className="flex-1">
            <strong className="block font-bold">Lembrete de Vencimento</strong>
            <span>
              {atrasadasQtd > 0
                ? `Você tem ${atrasadasQtd} conta(s) em atraso!`
                : `${vencendoHojeQtd} conta(s) vencem hoje!`}
            </span>
          </div>
          {atrasadasQtd > 0 && (
            <button
              onClick={() => setFiltroStatus('atrasado')}
              className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-bold text-[11px] flex-shrink-0 hover:bg-amber-700 cursor-pointer"
            >
              Ver
            </button>
          )}
        </div>
      )}

      {/* SELETOR RÁPIDO DE MÊS (COM BOTÕES E SUPORTE A SWIPE LATERAL) */}
      <div
        onTouchStart={handleTouchStartMes}
        onTouchEnd={handleTouchEndMes}
        className="flex items-center justify-between bg-white dark:bg-slate-900 p-2 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xs select-none touch-pan-y"
      >
        <button
          onClick={() => navegarMes(-1)}
          className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer min-h-[44px] min-w-[44px] flex items-center justify-center"
          aria-label="Mês anterior"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <div className="text-center px-1">
          <span className="font-extrabold text-sm text-slate-800 dark:text-slate-100 capitalize block">
            {formatarMesAno(mesSelecionado)}
          </span>
        </div>

        <button
          onClick={() => navegarMes(1)}
          className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer min-h-[44px] min-w-[44px] flex items-center justify-center"
          aria-label="Próximo mês"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>

      {/* FILTROS POR STATUS */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs scrollbar-none">
        <button
          onClick={() => setFiltroStatus('todas')}
          className={`px-3 py-1.5 rounded-full font-bold transition-all flex-shrink-0 cursor-pointer ${
            filtroStatus === 'todas'
              ? 'bg-blue-900 dark:bg-blue-600 text-white shadow-xs'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          Todas ({parcelas.length})
        </button>
        <button
          onClick={() => setFiltroStatus('pendente')}
          className={`px-3 py-1.5 rounded-full font-bold transition-all flex-shrink-0 cursor-pointer ${
            filtroStatus === 'pendente'
              ? 'bg-amber-600 text-white shadow-xs'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          A pagar ({parcelas.filter((p) => p.status === 'pendente').length})
        </button>
        <button
          onClick={() => setFiltroStatus('pago')}
          className={`px-3 py-1.5 rounded-full font-bold transition-all flex-shrink-0 cursor-pointer ${
            filtroStatus === 'pago'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          Pagas ({parcelas.filter((p) => p.status === 'pago').length})
        </button>
        <button
          onClick={() => setFiltroStatus('atrasado')}
          className={`px-3 py-1.5 rounded-full font-bold transition-all flex-shrink-0 cursor-pointer ${
            filtroStatus === 'atrasado'
              ? 'bg-rose-600 text-white shadow-xs'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          Atrasadas ({parcelas.filter((p) => p.status === 'atrasado').length})
        </button>
        <button
          onClick={() => setFiltroStatus('receitas')}
          className={`px-3 py-1.5 rounded-full font-bold transition-all flex-shrink-0 cursor-pointer ${
            filtroStatus === 'receitas'
              ? 'bg-emerald-700 text-white shadow-xs'
              : 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
          }`}
        >
          Receitas ({receitas.length})
        </button>
      </div>

      {/* LISTA DE CONTAS OU RECEITAS */}
      {carregando ? (
        <div className="py-12 text-center text-slate-400 text-xs">
          Carregando contas...
        </div>
      ) : filtroStatus === 'receitas' ? (
        receitas.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-8 text-center border border-emerald-200/80 dark:border-emerald-900/60 space-y-3">
            <ArrowDownLeft className="w-8 h-8 text-emerald-500 mx-auto opacity-70" />
            <div>
              <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
                Nenhuma receita cadastrada neste mês
              </p>
              <p className="text-xs text-slate-400 mt-1">
                Adicione seu salário ou outras entradas para ver quanto sobra no mês.
              </p>
            </div>
            <button
              type="button"
              onClick={onNovaReceita}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md transition-all cursor-pointer min-h-[44px]"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Adicionar Receita</span>
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {receitas.map((rec) => {
              const isRecebido = rec.status !== 'pendente';
              const tagTipo =
                rec.tipo === 'recorrente'
                  ? 'Todo mês'
                  : rec.tipo === 'parcelada' && (rec.total_parcelas || 1) > 1
                  ? `Parcela ${rec.numero_parcela || 1}/${rec.total_parcelas}`
                  : null;
              return (
                <div
                  key={rec.id}
                  className={`bg-white dark:bg-slate-900 rounded-2xl p-3.5 border shadow-2xs flex items-center justify-between gap-2.5 ${
                    isRecebido
                      ? 'border-emerald-200/80 dark:border-emerald-900/60'
                      : 'border-amber-200/80 dark:border-amber-900/60'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    {onAlternarStatusReceita ? (
                      <button
                        type="button"
                        onClick={() => onAlternarStatusReceita(rec)}
                        aria-label={isRecebido ? 'Marcar como a receber' : 'Marcar como recebido'}
                        title={isRecebido ? 'Clique para marcar como a receber' : 'Clique para marcar como recebido'}
                        className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 transition-transform active:scale-90 cursor-pointer ${
                          isRecebido
                            ? 'bg-emerald-500 text-white shadow-xs'
                            : 'border-2 border-amber-400 text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                        }`}
                      >
                        <Check className={`w-4 h-4 ${isRecebido ? 'stroke-[3]' : ''}`} />
                      </button>
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-400 flex items-center justify-center flex-shrink-0">
                        <ArrowDownLeft className="w-4 h-4" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h4 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {rec.descricao}
                        </h4>
                        {tagTipo && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {tagTipo}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {isRecebido ? 'Recebido em' : 'A receber em'} {formatarData(rec.data)}
                        {rec.observacoes ? ` • ${rec.observacoes}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <span
                      className={`font-mono font-extrabold text-sm mr-1 ${
                        isRecebido
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      + {formatarMoeda(rec.valor)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onEditarReceita(rec)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      aria-label="Editar receita"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onExcluirReceita(rec)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      aria-label="Excluir receita"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : parcelasFiltradas.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-8 text-center border border-slate-200 dark:border-slate-800 space-y-3">
          <Sparkles className="w-8 h-8 text-blue-500 mx-auto opacity-60" />
          <div>
            <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
              Nenhuma conta encontrada neste mês
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Toque no botão abaixo para adicionar um pagamento.
            </p>
          </div>
          <button
            onClick={onNovaConta}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md transition-all cursor-pointer min-h-[44px]"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>+ Adicionar Conta</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {parcelasFiltradas.map((p) => {
            const vencimentoAnterior =
              p.numero_parcela > 1
                ? mapaVencimentoAnterior.get(`${p.conta_id}-${p.numero_parcela - 1}`)
                : null;

            return (
              <ItemDespesaSwipeable
                key={p.id}
                parcela={p}
                estaAberto={cardAbertoId === p.id}
                onAbrir={() => setCardAbertoId(p.id)}
                onFechar={() => setCardAbertoId(null)}
                onEditar={onEditarParcela}
                onExcluir={onExcluirParcela}
                onPagarParcela={onPagarParcela}
                onDesfazerPagamento={onDesfazerPagamento}
                onVerDetalhes={onVerDetalhes}
                reducedMotion={reducedMotion}
                vencimentoAnterior={vencimentoAnterior}
                temLembrete={contasComLembrete.has(p.conta_id)}
                onToggleLembrete={handleToggleLembrete}
              />
            );
          })}
        </div>
      )}

      {/* Toast flutuante de confirmação do lembrete */}
      {toastLembrete && (
        <div
          className={`fixed bottom-24 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] px-4 py-2.5 rounded-2xl shadow-xl text-xs font-bold border flex items-center gap-2 animate-in fade-in slide-in-from-bottom-2 duration-200 pointer-events-none ${
            toastLembrete.alerta
              ? 'bg-amber-950/95 text-amber-100 border-amber-500/60'
              : 'bg-slate-900/95 dark:bg-white/95 text-white dark:text-slate-900 border-white/10 dark:border-slate-800'
          }`}
        >
          <Bell className="w-4 h-4 flex-shrink-0 text-amber-400 dark:text-amber-600 fill-amber-400 dark:fill-amber-600" />
          <span className="leading-snug">{toastLembrete.mensagem}</span>
        </div>
      )}

      {/* Botões tracejados no final da lista */}
      <div className="pt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
        <button
          onClick={onNovaConta}
          className="w-full py-3 px-3 rounded-2xl border-2 border-dashed border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
          <span>Nova Conta</span>
        </button>
        <button
          onClick={onNovaReceita}
          className="w-full py-3 px-3 rounded-2xl border-2 border-dashed border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <ArrowDownLeft className="w-4 h-4 stroke-[2.5]" />
          <span>Nova Receita</span>
        </button>
      </div>
    </div>
  );
};
