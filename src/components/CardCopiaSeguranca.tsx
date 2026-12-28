import React, { useRef, useState } from 'react';
import {
  Shield,
  Share2,
  RotateCcw,
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { ModalBase, ModalBotoesRodape } from './ModalBase';
import {
  criarECompartilharCopiaSeguranca,
  validarCopiaSeguranca,
  restaurarCopiaSeguranca,
  obterDataUltimaCopia,
  formatarDataCopia,
  ResultadoValidacaoCopiaValida,
} from '../utils/copiaSeguranca';

interface CardCopiaSegurancaProps {
  onDadosModificados: () => Promise<void>;
  setDarkMode?: (dark: boolean) => void;
  onCopiaRealizada?: () => void;
}

export const CardCopiaSeguranca: React.FC<CardCopiaSegurancaProps> = ({
  onDadosModificados,
  setDarkMode,
  onCopiaRealizada,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [ultimaCopiaIso, setUltimaCopiaIso] = useState<string | null>(() =>
    obterDataUltimaCopia()
  );
  const [processando, setProcessando] = useState(false);
  const [mensagemSucesso, setMensagemSucesso] = useState<string | null>(null);
  const [mensagemErro, setMensagemErro] = useState<string | null>(null);
  const [copiaPendente, setCopiaPendente] =
    useState<ResultadoValidacaoCopiaValida | null>(null);

  const ultimaCopiaFormatada = ultimaCopiaIso
    ? formatarDataCopia(ultimaCopiaIso)
    : null;

  const exibirSucesso = (texto: string) => {
    setMensagemErro(null);
    setMensagemSucesso(texto);
  };

  const handleFazerCopia = async () => {
    try {
      setProcessando(true);
      setMensagemErro(null);
      setMensagemSucesso(null);

      const resultado = await criarECompartilharCopiaSeguranca(__APP_VERSION__);
      const novaData = obterDataUltimaCopia();
      setUltimaCopiaIso(novaData);
      onCopiaRealizada?.();
      exibirSucesso(`Cópia de segurança de ${resultado.dataFormatada} gerada com sucesso.`);
    } catch (err: any) {
      console.error('Erro ao gerar cópia de segurança:', err);
      setMensagemErro(
        'Não foi possível gerar a cópia de segurança agora. Seus dados continuam salvos normalmente.'
      );
    } finally {
      setProcessando(false);
    }
  };

  const handleSelecionarArquivo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setMensagemErro(null);
    setMensagemSucesso(null);

    try {
      const texto = await file.text();
      const validacao = validarCopiaSeguranca(texto);

      if (!validacao.valido) {
        setMensagemErro(validacao.erro);
        return;
      }

      setCopiaPendente(validacao);
    } catch {
      setMensagemErro(
        'Este arquivo não é uma cópia válida do Em Dia. Nenhum dado foi alterado.'
      );
    }
  };

  const handleCancelarRestauracao = () => {
    if (processando) return;
    setCopiaPendente(null);
  };

  const handleConfirmarRestauracao = async () => {
    if (!copiaPendente) return;

    try {
      setProcessando(true);
      setMensagemErro(null);
      setMensagemSucesso(null);

      const { dataFormatada, darkModeAlterado } =
        await restaurarCopiaSeguranca(copiaPendente);

      setCopiaPendente(null);

      if (typeof darkModeAlterado === 'boolean' && setDarkMode) {
        setDarkMode(darkModeAlterado);
      }

      await onDadosModificados();
      exibirSucesso(`Cópia de ${dataFormatada} restaurada com sucesso.`);
    } catch (err: any) {
      console.error('Erro ao restaurar cópia de segurança:', err);
      setCopiaPendente(null);
      setMensagemErro(
        'Não foi possível restaurar este arquivo. Seus dados atuais foram mantidos.'
      );
    } finally {
      setProcessando(false);
    }
  };

  const resumoPendente = copiaPendente?.copia.resumo;

  return (
    <div
      data-testid="area-copia-seguranca"
      className="bg-white dark:bg-slate-900 p-5 sm:p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-3.5"
    >
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center flex-shrink-0">
          <Shield className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
            Cópia de segurança
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {ultimaCopiaFormatada
              ? `Última cópia: ${ultimaCopiaFormatada}`
              : 'Nenhuma cópia feita ainda'}
          </p>
        </div>
      </div>

      {mensagemSucesso && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
          <span>{mensagemSucesso}</span>
        </div>
      )}

      {mensagemErro && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 flex-shrink-0" />
          <span>{mensagemErro}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={handleFazerCopia}
          disabled={processando}
          className="flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white font-bold text-xs shadow-xs transition-all cursor-pointer disabled:opacity-50"
        >
          <Share2 className="w-4 h-4" />
          <span>Fazer cópia agora</span>
        </button>

        <div>
          <input
            type="file"
            ref={fileInputRef}
            accept=".json,application/json"
            onChange={handleSelecionarArquivo}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={processando}
            className="w-full flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs transition-colors cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Restaurar cópia</span>
          </button>
        </div>
      </div>

      <p className="text-[11px] text-slate-400 leading-snug">
        Guarde o arquivo no WhatsApp, e-mail ou arquivos do celular. A cópia não inclui a senha de acesso.
      </p>

      {/* Confirmação clara antes de substituir os dados */}
      <ModalBase
        aberto={copiaPendente !== null}
        onFechar={handleCancelarRestauracao}
        icone={<AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" />}
        titulo="Restaurar cópia de segurança?"
        subtitulo={copiaPendente ? `Cópia de ${copiaPendente.dataFormatada}` : undefined}
        tamanhoMaximo="max-w-md"
        rodape={
          <ModalBotoesRodape
            textoCancelar="Cancelar"
            textoConfirmar="Restaurar cópia"
            onCancelar={handleCancelarRestauracao}
            onConfirmar={handleConfirmarRestauracao}
            salvando={processando}
            textoSaving="Restaurando..."
            corConfirmar="laranja"
          />
        }
      >
        <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          <p>
            <strong>Os dados atuais deste aparelho serão substituídos</strong> pelos dados da cópia feita em{' '}
            <strong>{copiaPendente?.dataFormatada}</strong>.
          </p>

          {resumoPendente && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 text-[11px] text-slate-700 dark:text-slate-200 flex items-center justify-around">
              <span>
                <strong className="font-mono">{resumoPendente.contas}</strong> conta(s)
              </span>
              <span className="h-3.5 w-px bg-slate-200 dark:bg-slate-700" />
              <span>
                <strong className="font-mono">{resumoPendente.receitas}</strong> receita(s)
              </span>
              <span className="h-3.5 w-px bg-slate-200 dark:bg-slate-700" />
              <span>
                <strong className="font-mono">{resumoPendente.parcelas}</strong> parcela(s)
              </span>
            </div>
          )}

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            A senha de acesso deste aparelho continuará valendo.
          </p>
        </div>
      </ModalBase>
    </div>
  );
};
