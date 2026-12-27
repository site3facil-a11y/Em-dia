import React from 'react';
import { Sparkles, Download, AlertTriangle, ExternalLink } from 'lucide-react';
import { ResultadoChecagemAtualizacao, resumirNotasVersao } from '../utils/autoUpdater';

interface BannerAtualizacaoDiscretaProps {
  resultado: ResultadoChecagemAtualizacao;
  onAtualizar: () => void;
  onDepois: () => void;
}

export const BannerAtualizacaoDiscreta: React.FC<BannerAtualizacaoDiscretaProps> = ({
  resultado,
  onAtualizar,
  onDepois,
}) => {
  const { versao, exigeNovoApk, tamanhoFormatado, isDadosMoveis, release } = resultado;
  const versaoExibida = versao.startsWith('v') ? versao : `v${versao}`;
  const resumoNotas = resumirNotasVersao(release?.notes || release?.body, 110);

  return (
    <div
      data-testid="banner-atualizacao-discreta"
      className="mb-3.5 p-3.5 rounded-2xl bg-gradient-to-br from-blue-50 via-indigo-50/70 to-sky-50 dark:from-slate-800/95 dark:via-blue-950/50 dark:to-slate-900 border border-blue-200/90 dark:border-blue-800/60 shadow-xs space-y-2.5 animate-in fade-in slide-in-from-top-2 duration-300"
    >
      <div className="flex items-start gap-2.5">
        <div
          className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 shadow-xs mt-0.5 ${
            exigeNovoApk
              ? 'bg-amber-500 text-white'
              : 'bg-blue-600 dark:bg-blue-500 text-white'
          }`}
        >
          {exigeNovoApk ? (
            <AlertTriangle className="w-4 h-4" />
          ) : (
            <Sparkles className="w-4 h-4" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h4 className="font-extrabold text-xs text-slate-900 dark:text-white">
              Atualização disponível
            </h4>
            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-md bg-blue-100 dark:bg-blue-900/70 text-blue-800 dark:text-blue-200">
              {versaoExibida}
            </span>
            {isDadosMoveis && tamanhoFormatado && (
              <span className="text-[10px] font-semibold bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200 px-1.5 py-0.5 rounded-md">
                {tamanhoFormatado}
              </span>
            )}
          </div>

          <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug mt-0.5">
            {exigeNovoApk
              ? 'Esta atualização precisa ser instalada por fora (novo instalador do aplicativo).'
              : resumoNotas || 'Melhorias e correções prontas para instalar.'}
          </p>
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 pt-0.5">
        <button
          type="button"
          onClick={onDepois}
          className="px-3 py-1.5 rounded-xl text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 transition-colors cursor-pointer"
          title="Lembrar novamente mais tarde"
        >
          Depois
        </button>

        <button
          type="button"
          onClick={onAtualizar}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-[11px] font-bold active:scale-95 text-white shadow-xs transition-all cursor-pointer ${
            exigeNovoApk
              ? 'bg-amber-600 hover:bg-amber-700'
              : 'bg-blue-600 hover:bg-blue-700'
          }`}
        >
          {exigeNovoApk ? (
            <>
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Ver download</span>
            </>
          ) : (
            <>
              <Download className="w-3.5 h-3.5" />
              <span>Atualizar agora</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
