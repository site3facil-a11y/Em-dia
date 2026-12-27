import React, { useState } from 'react';
import { formatarMoeda } from '../utils/formatters';

export interface MesEvolucao {
  mesAno: string;
  label: string;
  pago: number;
  pendente: number;
  total: number;
  gastos?: number;
  economias?: number;
  receitas?: number;
  tipoMes?: 'passado' | 'atual' | 'futuro';
}

interface GraficoBarrasProps {
  dados: MesEvolucao[];
  mesAtivo?: string;
  onSelecionarMes?: (mesAno: string) => void;
}

export const GraficoBarras: React.FC<GraficoBarrasProps> = ({
  dados,
  mesAtivo,
  onSelecionarMes,
}) => {
  const [tooltipItem, setTooltipItem] = useState<MesEvolucao | null>(null);

  const maiorValor = Math.max(
    ...dados.map((d) => Math.max(d.total, d.receitas || 0)),
    100
  );

  return (
    <div className="flex flex-col h-full justify-between select-none">
      {/* Indicador de Legenda */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs pb-3 text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/80">
        <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-300">
          <span>Receita vs Despesa (5 Meses)</span>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-semibold">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500"></span>
            <span>Receita</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-rose-500"></span>
            <span>Despesa</span>
          </div>
        </div>
      </div>

      {/* Área das Barras dos 5 Meses */}
      <div className="h-52 w-full flex items-end justify-between gap-2 sm:gap-4 pt-4 pb-2">
        {dados.map((item) => {
          const isAtual = item.mesAno === mesAtivo;
          const isPassado = item.tipoMes === 'passado';

          const receitaMes = item.receitas || 0;
          const despesaMes = item.total;

          const alturaReceita = receitaMes > 0 ? Math.max(6, (receitaMes / maiorValor) * 100) : 4;
          const alturaDespesa = despesaMes > 0 ? Math.max(6, (despesaMes / maiorValor) * 100) : 4;

          return (
            <div
              key={item.mesAno}
              onClick={() => onSelecionarMes && onSelecionarMes(item.mesAno)}
              onMouseEnter={() => setTooltipItem(item)}
              onMouseLeave={() => setTooltipItem(null)}
              className={`flex-1 flex flex-col items-center justify-end h-full group cursor-pointer transition-all ${
                isAtual ? 'scale-105' : 'hover:opacity-90'
              }`}
            >
              {/* Badge indicativo no topo da coluna */}
              <div className="mb-1 text-center">
                <span
                  className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded-md uppercase tracking-wider block ${
                    isAtual
                      ? 'bg-blue-600 text-white shadow-xs'
                      : isPassado
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                      : 'bg-indigo-50 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300'
                  }`}
                >
                  {isAtual ? 'Atual' : isPassado ? 'Passado' : 'Previsão'}
                </span>
              </div>

              {/* Colunas lado a lado: Receita (verde) e Despesa (vermelho) */}
              <div className="w-full flex items-end justify-center gap-1 h-full px-1">
                <div
                  style={{ height: `${alturaReceita}%` }}
                  className={`w-1/2 max-w-[28px] rounded-t transition-all ${
                    receitaMes > 0
                      ? 'bg-emerald-500 dark:bg-emerald-600 group-hover:brightness-110'
                      : 'bg-slate-200/50 dark:bg-slate-800/40'
                  }`}
                  title={`Receita: ${formatarMoeda(receitaMes)}`}
                />
                <div
                  style={{ height: `${alturaDespesa}%` }}
                  className={`w-1/2 max-w-[28px] rounded-t transition-all ${
                    despesaMes > 0
                      ? 'bg-rose-500 dark:bg-rose-600 group-hover:brightness-110'
                      : 'bg-slate-200/50 dark:bg-slate-800/40'
                  }`}
                  title={`Despesa: ${formatarMoeda(despesaMes)} (Pago: ${formatarMoeda(item.pago)} • A pagar: ${formatarMoeda(item.pendente)})`}
                />
              </div>

              {/* Rótulo do Mês e Valor de Saldo / Despesa */}
              <div className="mt-2 text-center w-full">
                <span
                  className={`text-xs block transition-colors ${
                    isAtual
                      ? 'font-extrabold text-blue-700 dark:text-blue-400'
                      : 'font-semibold text-slate-600 dark:text-slate-400 group-hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </span>
                <span
                  className={`text-[10px] font-mono font-bold block ${
                    receitaMes > 0 || despesaMes > 0
                      ? receitaMes - despesaMes >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-400'
                  }`}
                >
                  {formatarMoeda(receitaMes - despesaMes)}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Detalhe do mês ao passar o mouse ou em foco */}
      <div className="pt-2.5 min-h-[40px] flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 mt-2">
        {tooltipItem ? (
          <>
            <span className="font-bold text-slate-900 dark:text-white text-[11px]">
              {tooltipItem.label}:
            </span>
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
              <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                Entrou: {formatarMoeda(tooltipItem.receitas || 0)}
              </span>
              <span className="text-rose-600 dark:text-rose-400 font-bold">
                Saiu: {formatarMoeda(tooltipItem.total)}
              </span>
              <span
                className={`font-extrabold ${
                  (tooltipItem.receitas || 0) - tooltipItem.total >= 0
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-rose-700 dark:text-rose-300'
                }`}
              >
                {(tooltipItem.receitas || 0) - tooltipItem.total >= 0 ? 'Sobrou: ' : 'Faltou: '}
                {formatarMoeda(Math.abs((tooltipItem.receitas || 0) - tooltipItem.total))}
              </span>
            </div>
          </>
        ) : (
          <span className="text-[11px] text-slate-400 italic mx-auto text-center">
            Toque em qualquer mês para ver receitas e despesas do período
          </span>
        )}
      </div>
    </div>
  );
};
