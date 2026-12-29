import React from 'react';
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  TrendingUp,
  Wallet,
  ArrowUp,
  ArrowDown,
  ArrowUpRight,
  ArrowDownRight,
} from 'lucide-react';
import { DashboardMetrics } from '../types';
import { formatarMoeda, formatarMesAno } from '../utils/formatters';
import { GraficoBarras } from './GraficoBarras';

interface GraficosSimplesViewProps {
  metrics: DashboardMetrics | null;
  mesSelecionado: string;
  setMesSelecionado: (mes: string) => void;
  carregando: boolean;
}

export function calcularComparacaoProximoMes(
  mesSelecionado: string,
  evolucaoMensal: DashboardMetrics['evolucaoMensal'],
  totalGastosMesFallback: number
) {
  const [anoRef, mesRefNum] = mesSelecionado.split('-').map(Number);
  const dtProximo = new Date(anoRef, mesRefNum, 1);
  const proximoMesAno = `${dtProximo.getFullYear()}-${String(dtProximo.getMonth() + 1).padStart(2, '0')}`;

  const dadosMesAtual = evolucaoMensal.find((m) => m.mesAno === mesSelecionado);
  const gastosMesAtual = dadosMesAtual ? dadosMesAtual.total : totalGastosMesFallback;

  const dadosProximo = evolucaoMensal.find((m) => m.mesAno === proximoMesAno);
  const gastosProximoMes = dadosProximo ? dadosProximo.total : 0;

  const diferencaGastos = gastosProximoMes - gastosMesAtual;
  let percentualGastos = '0';
  if (gastosMesAtual > 0) {
    const p = (Math.abs(diferencaGastos) / gastosMesAtual) * 100;
    percentualGastos = p % 1 === 0 ? p.toFixed(0) : p.toFixed(1).replace('.', ',');
  } else if (gastosProximoMes > 0) {
    percentualGastos = '100';
  }

  return {
    proximoMesAno,
    gastosMesAtual,
    gastosProximoMes,
    diferencaGastos,
    percentualGastos,
  };
}

export const GraficosSimplesView: React.FC<GraficosSimplesViewProps> = ({
  metrics,
  mesSelecionado,
  setMesSelecionado,
  carregando,
}) => {
  const navegarMes = (direcao: number) => {
    const [ano, mes] = mesSelecionado.split('-').map(Number);
    const d = new Date(ano, mes - 1 + direcao, 1);
    setMesSelecionado(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };

  if (carregando || !metrics) {
    return (
      <div className="py-16 text-center text-slate-400 text-xs">
        Carregando balanço...
      </div>
    );
  }

  const {
    totalGastosMes,
    totalEconomiasMes,
    reservaAcumuladaTotal,
    totalReceitasMes,
    totalRecebidoMes = 0,
    totalAReceberMes = 0,
    saldoMes,
    evolucaoMensal,
  } = metrics;

  const sobrou = saldoMes >= 0;

  // Comparação do próximo mês com o mês atual (usando o mesmo total do gráfico de 5 meses)
  const {
    proximoMesAno,
    gastosMesAtual,
    gastosProximoMes,
    diferencaGastos,
    percentualGastos,
  } = calcularComparacaoProximoMes(mesSelecionado, evolucaoMensal, totalGastosMes);

  // Cálculos da previsão futura (próximos 2 meses) e histórico (2 meses anteriores)
  const mesesFuturos = evolucaoMensal.filter((m) => m.tipoMes === 'futuro');
  const totalComprometidoFuturo = mesesFuturos.reduce((acc, m) => acc + m.total, 0);

  const mesesPassados = evolucaoMensal.filter((m) => m.tipoMes === 'passado');
  const totalGastoPassado = mesesPassados.reduce((acc, m) => acc + m.pago, 0);

  return (
    <div className="space-y-4 pb-20">
      {/* Seletor de Mês Simples com Setas */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-2 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center justify-between">
        <button
          onClick={() => navegarMes(-1)}
          className="p-2 rounded-xl text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          title="Mês Anterior"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div className="text-center">
          <span className="font-extrabold text-sm text-slate-800 dark:text-slate-100">
            {formatarMesAno(mesSelecionado)}
          </span>
          <span className="text-[10px] text-slate-400 block">
            Mês de Referência
          </span>
        </div>
        <button
          onClick={() => navegarMes(1)}
          className="p-2 rounded-xl text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          title="Próximo Mês"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>

      {/* CARDS RESUMO DO MÊS: COMPARAÇÃO PRÓXIMO MÊS VS ATUAL E ECONOMIAS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* Comparação dos Gastos do Próximo Mês com o Mês Atual */}
        <div
          data-testid="cartao-comparacao-gastos"
          className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xs"
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              1. Próximo Mês ({formatarMesAno(proximoMesAno)})
            </span>
            <div className="w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Wallet className="w-4 h-4" />
            </div>
          </div>
          <h4 className="text-2xl font-extrabold font-mono text-slate-900 dark:text-white">
            {formatarMoeda(gastosProximoMes)}
          </h4>
          <div className="flex items-center gap-1.5 mt-2 text-xs font-semibold flex-wrap">
            {diferencaGastos > 0 ? (
              <span className="inline-flex items-center gap-0.5 text-rose-600 dark:text-rose-400 font-mono font-bold">
                <ArrowUp className="w-3.5 h-3.5 stroke-[2.5]" />
                +{formatarMoeda(diferencaGastos)} (+{percentualGastos}%)
              </span>
            ) : diferencaGastos < 0 ? (
              <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400 font-mono font-bold">
                <ArrowDown className="w-3.5 h-3.5 stroke-[2.5]" />
                -{formatarMoeda(Math.abs(diferencaGastos))} (-{percentualGastos}%)
              </span>
            ) : (
              <span className="inline-flex items-center gap-0.5 text-slate-500 dark:text-slate-400 font-mono font-bold">
                <span>=</span> R$ 0,00 (0%)
              </span>
            )}
            <span className="text-[11px] text-slate-400 font-normal">
              em relação a {formatarMesAno(mesSelecionado)} ({formatarMoeda(gastosMesAtual)})
            </span>
          </div>
        </div>

        {/* Economias (Porquinho) */}
        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/20 shadow-2xs">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider">
              2. Economias (Porquinho)
            </span>
            <div className="w-7 h-7 rounded-lg bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <h4 className="text-2xl font-extrabold font-mono text-emerald-600 dark:text-emerald-400">
            {formatarMoeda(totalEconomiasMes)}
          </h4>
          <p className="text-[11px] text-emerald-800/80 dark:text-emerald-400/80 mt-1">
            Dinheiro planejado para o Porquinho neste mês
          </p>
          {reservaAcumuladaTotal > 0 && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-2 pt-1.5 border-t border-emerald-200/60 dark:border-emerald-900/40 flex items-center justify-between">
              <span>Total guardado no Porquinho:</span>
              <strong className="font-mono text-emerald-700 dark:text-emerald-300">
                {formatarMoeda(reservaAcumuladaTotal)}
              </strong>
            </div>
          )}
        </div>
      </div>

      {/* GRÁFICO DE BARRAS DOS 5 MESES (RECEITA VS DESPESA) */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-blue-800 dark:text-blue-400" />
            <h3 className="font-bold text-sm text-slate-900 dark:text-white">
              Receita e Despesa (5 Meses)
            </h3>
          </div>
        </div>

        <p className="text-xs text-slate-500">
          Compare o que <strong>entrou</strong> e o que <strong>saiu</strong> nos 2 meses anteriores, no mês atual e nos próximos 2 meses.
        </p>

        {/* Componente Gráfico dos 5 Meses */}
        <div className="h-72">
          <GraficoBarras
            dados={evolucaoMensal}
            mesAtivo={mesSelecionado}
            onSelecionarMes={(m) => setMesSelecionado(m)}
          />
        </div>

        {/* Resumo Rápido Passado vs Futuro */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 flex items-center justify-center flex-shrink-0">
              <ArrowDownRight className="w-4 h-4" />
            </div>
            <div>
              <span className="text-[11px] text-slate-500 block">Total Pago nos 2 Meses Anteriores</span>
              <strong className="font-mono text-sm text-slate-900 dark:text-white">
                {formatarMoeda(totalGastoPassado)}
              </strong>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 flex items-center justify-center flex-shrink-0">
              <ArrowUpRight className="w-4 h-4" />
            </div>
            <div>
              <span className="text-[11px] text-slate-500 block">Gastos Futuros (Próximos 2 Meses)</span>
              <strong className="font-mono text-sm text-indigo-700 dark:text-indigo-300">
                {formatarMoeda(totalComprometidoFuturo)}
              </strong>
            </div>
          </div>
        </div>
      </div>

      {/* RESUMO DISCRETO DO MÊS: ENTROU, SAIU, SOBROU/FALTOU COM DETALHAMENTO DE RECEBIDO E A RECEBER */}
      <div
        data-testid="resumo-entrou-saiu-sobrou"
        className="bg-white/80 dark:bg-slate-900/70 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 space-y-2 text-[11px]"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex-1 text-left min-w-0">
            <span className="text-[10px] text-slate-400 font-semibold block leading-tight">
              Entrou
            </span>
            <strong className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-xs truncate block">
              {formatarMoeda(totalReceitasMes)}
            </strong>
          </div>

          <div className="h-6 w-px bg-slate-200 dark:bg-slate-800 flex-shrink-0" />

          <div className="flex-1 text-center min-w-0">
            <span className="text-[10px] text-slate-400 font-semibold block leading-tight">
              Saiu
            </span>
            <strong className="font-mono font-bold text-rose-600 dark:text-rose-400 text-xs truncate block">
              {formatarMoeda(totalGastosMes)}
            </strong>
          </div>

          <div className="h-6 w-px bg-slate-200 dark:bg-slate-800 flex-shrink-0" />

          <div className="flex-1 text-right min-w-0">
            <span className="text-[10px] text-slate-400 font-semibold block leading-tight">
              {sobrou ? 'Sobrou' : 'Faltou'}
            </span>
            <strong
              className={`font-mono font-bold text-xs truncate block ${
                sobrou
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {formatarMoeda(Math.abs(saldoMes))}
            </strong>
          </div>
        </div>

        {/* Detalhe discreto: o que já foi recebido e o que ainda falta receber */}
        <div
          data-testid="resumo-recebido-a-receber"
          className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400"
        >
          <div className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />
            <span>Recebido:</span>
            <strong className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
              {formatarMoeda(totalRecebidoMes)}
            </strong>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 inline-block" />
            <span>A receber:</span>
            <strong className="font-mono font-bold text-amber-600 dark:text-amber-400">
              {formatarMoeda(totalAReceberMes)}
            </strong>
          </div>
        </div>
      </div>
    </div>
  );
};
