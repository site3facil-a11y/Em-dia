import React, { useRef, useState } from 'react';
import {
  Shield,
  Share2,
  RotateCcw,
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
  FolderOpen,
  Download,
} from 'lucide-react';
import { ModalBase, ModalBotoesRodape } from './ModalBase';
import {
  salvarCopiaEmDestino,
  validarCopiaSeguranca,
  restaurarCopiaSeguranca,
  obterDataUltimaCopia,
  obterInfoUltimaCopia,
  formatarDataCopia,
  formatarDataHoraCopia,
  DestinoCopiaSeguranca,
  InfoUltimaCopia,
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
  const [ultimaCopiaInfo, setUltimaCopiaInfo] = useState<InfoUltimaCopia | null>(() =>
    obterInfoUltimaCopia()
  );
  const [modalDestinoAberto, setModalDestinoAberto] = useState(false);
  const [processando, setProcessando] = useState(false);
  const [mensagemSucesso, setMensagemSucesso] = useState<string | null>(null);
  const [detalheCopiaSalva, setDetalheCopiaSalva] = useState<{
    fileName: string;
    localExibicao: string;
    dataFormatada: string;
  } | null>(null);
  const [mensagemErro, setMensagemErro] = useState<string | null>(null);
  const [copiaPendente, setCopiaPendente] =
    useState<ResultadoValidacaoCopiaValida | null>(null);

  const ultimaCopiaFormatada = ultimaCopiaInfo?.criadoEm
    ? formatarDataHoraCopia(ultimaCopiaInfo.criadoEm)
    : ultimaCopiaIso
    ? formatarDataCopia(ultimaCopiaIso)
    : null;

  const handleSalvarDestino = async (destino: DestinoCopiaSeguranca) => {
    try {
      setProcessando(true);
      setModalDestinoAberto(false);
      setMensagemErro(null);
      setMensagemSucesso(null);
      setDetalheCopiaSalva(null);

      const resultado = await salvarCopiaEmDestino(destino, __APP_VERSION__);
      setUltimaCopiaIso(obterDataUltimaCopia());
      setUltimaCopiaInfo(obterInfoUltimaCopia());
      onCopiaRealizada?.();

      setDetalheCopiaSalva({
        fileName: resultado.fileName,
        localExibicao: resultado.localExibicao,
        dataFormatada: resultado.dataFormatada,
      });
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
    setDetalheCopiaSalva(null);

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
      setDetalheCopiaSalva(null);

      const { dataFormatada, darkModeAlterado } =
        await restaurarCopiaSeguranca(copiaPendente);

      setCopiaPendente(null);

      if (typeof darkModeAlterado === 'boolean' && setDarkMode) {
        setDarkMode(darkModeAlterado);
      }

      await onDadosModificados();
      setMensagemSucesso(`Cópia de ${dataFormatada} restaurada com sucesso.`);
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
          {ultimaCopiaFormatada ? (
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 space-y-0.5">
              <p>Última cópia: {ultimaCopiaFormatada}</p>
              {ultimaCopiaInfo && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug break-all">
                  Local: <span className="font-semibold text-slate-700 dark:text-slate-200">{ultimaCopiaInfo.localExibicao}</span>
                  {' · '}
                  <span className="font-mono text-[11px]">{ultimaCopiaInfo.fileName}</span>
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Nenhuma cópia feita ainda
            </p>
          )}
        </div>
      </div>

      {detalheCopiaSalva && (
        <div
          data-testid="confirmacao-local-copia"
          className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 text-xs space-y-1.5"
        >
          <div className="flex items-center gap-2 font-bold">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
            <span>Cópia de {detalheCopiaSalva.dataFormatada} salva com sucesso</span>
          </div>
          <p className="leading-snug pl-6">
            Local onde foi guardada:{' '}
            <strong className="font-extrabold">{detalheCopiaSalva.localExibicao}</strong>
          </p>
          <p className="leading-snug pl-6 break-all">
            Arquivo:{' '}
            <span className="font-mono font-semibold">{detalheCopiaSalva.fileName}</span>
          </p>
        </div>
      )}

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
          onClick={() => {
            setMensagemErro(null);
            setModalDestinoAberto(true);
          }}
          disabled={processando}
          className="flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white font-bold text-xs shadow-xs transition-all cursor-pointer disabled:opacity-50"
        >
          <Download className="w-4 h-4" />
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
        Escolha salvar direto em Documentos ou Downloads para encontrar fácil depois, ou compartilhe pelo WhatsApp ou e-mail. A cópia não inclui a senha de acesso.
      </p>

      {/* Escolha simples de onde guardar a cópia */}
      <ModalBase
        aberto={modalDestinoAberto}
        onFechar={() => {
          if (!processando) setModalDestinoAberto(false);
        }}
        icone={<Shield className="w-5 h-5 text-blue-600 dark:text-blue-400" />}
        titulo="Onde deseja guardar a cópia?"
        subtitulo="Escolha uma pasta fácil de encontrar ou compartilhe"
        tamanhoMaximo="max-w-md"
      >
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => handleSalvarDestino('documentos')}
            disabled={processando}
            className="w-full flex items-center gap-3.5 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-blue-50 dark:hover:bg-blue-950/30 hover:border-blue-300 dark:hover:border-blue-800 text-left transition-colors cursor-pointer disabled:opacity-50"
          >
            <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 flex items-center justify-center flex-shrink-0">
              <FolderOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <span className="text-sm font-bold text-slate-900 dark:text-white block">
                Salvar em Documentos
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 block">
                Guarda direto na pasta Documentos do celular
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSalvarDestino('downloads')}
            disabled={processando}
            className="w-full flex items-center gap-3.5 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 hover:border-emerald-300 dark:hover:border-emerald-800 text-left transition-colors cursor-pointer disabled:opacity-50"
          >
            <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 flex items-center justify-center flex-shrink-0">
              <Download className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <span className="text-sm font-bold text-slate-900 dark:text-white block">
                Salvar em Downloads
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 block">
                Guarda direto na pasta Downloads do celular
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSalvarDestino('compartilhar')}
            disabled={processando}
            className="w-full flex items-center gap-3.5 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-left transition-colors cursor-pointer disabled:opacity-50"
          >
            <div className="w-10 h-10 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center flex-shrink-0">
              <Share2 className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <span className="text-sm font-bold text-slate-900 dark:text-white block">
                Compartilhar
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 block">
                Enviar para WhatsApp, e-mail, Drive ou arquivos
              </span>
            </div>
          </button>
        </div>
      </ModalBase>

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
