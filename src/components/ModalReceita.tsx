import React, { useState, useEffect, useCallback } from 'react';
import { ArrowDownLeft, AlertCircle } from 'lucide-react';
import { Receita } from '../types';
import { NovaReceitaInput, EditarReceitaInput } from '../db/repository';
import { getHojeString } from '../utils/formatters';
import { parseMoedaParaCentavos, centavosParaReais } from '../utils/finance';
import { ModalBase, ModalBotoesRodape } from './ModalBase';

interface ModalReceitaProps {
  aberto: boolean;
  onFechar: () => void;
  receita?: Receita | null;
  onSalvarNova: (input: NovaReceitaInput) => Promise<number | void>;
  onSalvarEdicao: (input: EditarReceitaInput) => Promise<void>;
}

export const ModalReceita: React.FC<ModalReceitaProps> = ({
  aberto,
  onFechar,
  receita,
  onSalvarNova,
  onSalvarEdicao,
}) => {
  const isEdicao = Boolean(receita);

  const [descricao, setDescricao] = useState('');
  const [valorStr, setValorStr] = useState('');
  const [data, setData] = useState(getHojeString());
  const [observacoes, setObservacoes] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const resetForm = useCallback(() => {
    if (receita) {
      setDescricao(receita.descricao || '');
      setValorStr(
        new Intl.NumberFormat('pt-BR', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).format(centavosParaReais(receita.valor))
      );
      setData(receita.data || getHojeString());
      setObservacoes(receita.observacoes || '');
    } else {
      setDescricao('');
      setValorStr('');
      setData(getHojeString());
      setObservacoes('');
    }
    setErro(null);
    setSalvando(false);
  }, [receita]);

  useEffect(() => {
    if (aberto) {
      resetForm();
    }
  }, [aberto, resetForm]);

  if (!aberto) return null;

  const valorCentavos = parseMoedaParaCentavos(valorStr);

  const sugestaoFormatada =
    valorStr.trim() !== '' &&
    !valorStr.includes(',') &&
    !valorStr.includes('.') &&
    valorCentavos > 0
      ? new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
          valorCentavos / 100
        )
      : null;

  const handleValorBlur = () => {
    const limpo = valorStr.trim();
    if (!limpo) return;
    const centavos = parseMoedaParaCentavos(limpo);
    if (centavos > 0) {
      setValorStr(
        new Intl.NumberFormat('pt-BR', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).format(centavos / 100)
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!descricao.trim()) {
      setErro('Informe a descrição da receita.');
      return;
    }
    if (valorCentavos <= 0) {
      setErro('O valor deve ser maior que zero.');
      return;
    }
    if (!data) {
      setErro('Informe a data de recebimento.');
      return;
    }

    try {
      setSalvando(true);
      setErro(null);
      if (isEdicao && receita) {
        await onSalvarEdicao({
          id: receita.id,
          descricao: descricao.trim(),
          valor: valorCentavos / 100,
          data,
          observacoes: observacoes.trim() || undefined,
        });
      } else {
        await onSalvarNova({
          descricao: descricao.trim(),
          valor: valorCentavos / 100,
          data,
          observacoes: observacoes.trim() || undefined,
        });
      }
      onFechar();
    } catch (err: any) {
      setErro(err?.message || 'Não foi possível salvar a receita.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <ModalBase
      aberto={aberto}
      onFechar={onFechar}
      icone={
        <div className="w-10 h-10 -m-2.5 rounded-2xl bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
          <ArrowDownLeft className="w-5 h-5" />
        </div>
      }
      titulo={isEdicao ? 'Editar Receita' : 'Nova Receita'}
      subtitulo="Registre salário ou outras entradas do mês"
      asForm={true}
      onSubmit={handleSubmit}
      tamanhoMaximo="max-w-lg"
      rodape={
        <ModalBotoesRodape
          textoCancelar="Cancelar"
          textoConfirmar={isEdicao ? 'Salvar Alterações' : 'Salvar Receita'}
          textoSaving="Gravando..."
          onCancelar={onFechar}
          salvando={salvando}
          corConfirmar="verde"
        />
      }
    >
      {erro && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{erro}</span>
        </div>
      )}

      <div>
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
          Descrição *
        </label>
        <input
          type="text"
          required
          placeholder="Ex: Salário, Renda extra, Aluguel recebido..."
          value={descricao}
          onChange={(e) => setDescricao(e.target.value)}
          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Valor (R$) *
          </label>
          <div className="relative">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
              R$
            </span>
            <input
              type="text"
              inputMode="decimal"
              required
              placeholder="0,00"
              value={valorStr}
              onChange={(e) => setValorStr(e.target.value)}
              onBlur={handleValorBlur}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl pl-9 pr-3.5 py-2.5 text-sm font-mono font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
          {sugestaoFormatada && (
            <button
              type="button"
              onClick={() => setValorStr(sugestaoFormatada)}
              className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 px-2 py-0.5 rounded-lg border border-emerald-200 dark:border-emerald-800 cursor-pointer transition-all active:scale-95"
            >
              Sugerir: R$ {sugestaoFormatada}
            </button>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Data *
          </label>
          <input
            type="date"
            required
            value={data}
            onChange={(e) => setData(e.target.value)}
            className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600 font-mono"
          />
        </div>
      </div>

      <div>
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
          Observações (opcional)
        </label>
        <input
          type="text"
          placeholder="Ex: Pagamento quinzenal, bônus..."
          value={observacoes}
          onChange={(e) => setObservacoes(e.target.value)}
          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
        />
      </div>
    </ModalBase>
  );
};
