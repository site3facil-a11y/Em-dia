import React, { useState, useEffect } from 'react';
import {
  Lock,
  ShieldCheck,
  KeyRound,
  Fingerprint,
  AlertTriangle,
  CheckCircle,
  Unlock,
  Mail,
} from 'lucide-react';
import {
  obterConfigSenha,
  ativarSenha,
  trocarSenha,
  desativarSenha,
  atualizarEmailRecuperacao,
  validarFormatoSenha,
  validarFormatoEmail,
  mascararEmail,
  definirBiometriaAtiva,
  verificarBiometriaDisponivel,
  isServicoEmailRecuperacaoConfigurado,
} from '../utils/senhaAcesso';
import { ModalBase, ModalBotoesRodape } from './ModalBase';

interface CardSenhaAcessoProps {
  onBloquearAgora?: () => void;
}

type ModoModalSenha = 'ativar' | 'trocar' | 'email' | 'desativar' | null;

export const CardSenhaAcesso: React.FC<CardSenhaAcessoProps> = ({ onBloquearAgora }) => {
  const [config, setConfig] = useState(() => obterConfigSenha());
  const [biometriaDisponivel, setBiometriaDisponivel] = useState(false);
  const [modoModal, setModoModal] = useState<ModoModalSenha>(null);

  const [senhaAtual, setSenhaAtual] = useState('');
  const [novaSenha, setNovaSenha] = useState('');
  const [confirmarSenha, setConfirmarSenha] = useState('');
  const [emailRecuperacao, setEmailRecuperacao] = useState('');
  const [erroModal, setErroModal] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [msgSucesso, setMsgSucesso] = useState<string | null>(null);

  const servicoEmailConfigurado = isServicoEmailRecuperacaoConfigurado();

  useEffect(() => {
    let ativo = true;
    verificarBiometriaDisponivel().then((disp) => {
      if (ativo) setBiometriaDisponivel(disp);
    });
    return () => {
      ativo = false;
    };
  }, []);

  const abrirModal = (modo: ModoModalSenha) => {
    setSenhaAtual('');
    setNovaSenha('');
    setConfirmarSenha('');
    setEmailRecuperacao(modo === 'email' ? config?.emailRecuperacao || '' : '');
    setErroModal(null);
    setModoModal(modo);
  };

  const fecharModal = () => {
    if (salvando) return;
    setModoModal(null);
    setSenhaAtual('');
    setNovaSenha('');
    setConfirmarSenha('');
    setEmailRecuperacao('');
    setErroModal(null);
  };

  const notificar = (texto: string) => {
    setMsgSucesso(texto);
    setTimeout(() => setMsgSucesso(null), 4000);
  };

  const apenasDigitos = (val: string) => val.replace(/\D/g, '').slice(0, 6);

  const handleConfirmar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroModal(null);

    try {
      setSalvando(true);
      if (modoModal === 'ativar') {
        if (!validarFormatoSenha(novaSenha)) {
          setErroModal('A senha deve ter de 4 a 6 números.');
          return;
        }
        if (novaSenha !== confirmarSenha) {
          setErroModal('As duas senhas não são iguais.');
          return;
        }
        const emailLimpo = emailRecuperacao.trim();
        if (emailLimpo && !validarFormatoEmail(emailLimpo)) {
          setErroModal('Informe um e-mail de recuperação válido.');
          return;
        }
        const novaConfig = await ativarSenha(novaSenha, {
          biometriaAtiva: false,
          emailRecuperacao: emailLimpo || undefined,
        });
        setConfig(novaConfig);
        fecharModal();
        notificar('Senha de acesso ativada neste aparelho.');
      } else if (modoModal === 'trocar') {
        if (!validarFormatoSenha(novaSenha)) {
          setErroModal('A nova senha deve ter de 4 a 6 números.');
          return;
        }
        if (novaSenha !== confirmarSenha) {
          setErroModal('As duas senhas novas não são iguais.');
          return;
        }
        await trocarSenha(senhaAtual, novaSenha);
        setConfig(obterConfigSenha());
        fecharModal();
        notificar('Senha alterada com sucesso.');
      } else if (modoModal === 'email') {
        if (!validarFormatoEmail(emailRecuperacao)) {
          setErroModal('Informe um e-mail de recuperação válido.');
          return;
        }
        const atualizado = await atualizarEmailRecuperacao(senhaAtual, emailRecuperacao);
        setConfig(atualizado);
        fecharModal();
        notificar('E-mail de recuperação salvo com sucesso.');
      } else if (modoModal === 'desativar') {
        await desativarSenha(senhaAtual);
        setConfig(null);
        fecharModal();
        notificar('Senha de acesso desativada.');
      }
    } catch (err: any) {
      setErroModal(err?.message || 'Não foi possível concluir a operação.');
    } finally {
      setSalvando(false);
    }
  };

  const handleToggleBiometria = () => {
    if (!config) return;
    const novoValor = !config.biometriaAtiva;
    definirBiometriaAtiva(novoValor);
    setConfig(obterConfigSenha());
    notificar(novoValor ? 'Biometria ativada como opção junto da senha.' : 'Biometria desativada.');
  };

  const senhaAtiva = Boolean(config);

  return (
    <div className="bg-white dark:bg-slate-900 p-5 sm:p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <div
            className={`w-10 h-10 rounded-2xl flex items-center justify-center border ${
              senhaAtiva
                ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            {senhaAtiva ? <ShieldCheck className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Senha de acesso
              </h4>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                  senhaAtiva
                    ? 'bg-emerald-50 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                }`}
              >
                {senhaAtiva ? 'Ativa' : 'Desativada'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Peça uma senha numérica de 4 a 6 dígitos para abrir o app
            </p>
          </div>
        </div>
      </div>

      {msgSucesso && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
          <CheckCircle className="w-4 h-4 flex-shrink-0 text-emerald-600" />
          <span>{msgSucesso}</span>
        </div>
      )}

      {!senhaAtiva ? (
        <button
          type="button"
          onClick={() => abrirModal('ativar')}
          className="w-full py-2.5 px-4 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 active:scale-98 text-white font-bold text-xs shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer"
        >
          <Lock className="w-3.5 h-3.5" />
          <span>Ativar senha</span>
        </button>
      ) : (
        <div className="space-y-3">
          {/* E-mail de recuperação cadastrado */}
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Mail className="w-4 h-4 text-blue-600 dark:text-blue-400 flex-shrink-0" />
              <div className="min-w-0">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block">
                  E-mail de recuperação
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block truncate">
                  {config?.emailRecuperacao
                    ? mascararEmail(config.emailRecuperacao)
                    : 'Nenhum e-mail cadastrado ainda'}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => abrirModal('email')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold text-slate-700 dark:text-slate-200 flex-shrink-0 cursor-pointer transition-colors"
            >
              {config?.emailRecuperacao ? 'Alterar' : 'Cadastrar'}
            </button>
          </div>

          {biometriaDisponivel && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Fingerprint className="w-5 h-5 text-blue-600 dark:text-blue-400 flex-shrink-0" />
                <div>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block">
                    Usar biometria (opcional)
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Desbloquear com digital ou rosto além da senha
                  </span>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={config?.biometriaAtiva || false}
                aria-label="Usar biometria"
                onClick={handleToggleBiometria}
                className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer flex items-center p-0.5 flex-shrink-0 ${
                  config?.biometriaAtiva ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform ${
                    config?.biometriaAtiva ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => abrirModal('trocar')}
              className="py-2.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Trocar senha</span>
            </button>

            <button
              type="button"
              onClick={() => abrirModal('desativar')}
              className="py-2.5 px-3 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-950/60 text-rose-700 dark:text-rose-300 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>Desativar senha</span>
            </button>
          </div>

          {onBloquearAgora && (
            <button
              type="button"
              onClick={onBloquearAgora}
              className="w-full py-2 px-3 rounded-xl text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
            >
              Bloquear agora
            </button>
          )}
        </div>
      )}

      {/* Modal: Ativar / Trocar / E-mail de recuperação / Desativar */}
      <ModalBase
        aberto={modoModal !== null}
        onFechar={fecharModal}
        icone={modoModal === 'email' ? <Mail className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
        titulo={
          modoModal === 'ativar'
            ? 'Ativar senha de acesso'
            : modoModal === 'trocar'
            ? 'Trocar senha de acesso'
            : modoModal === 'email'
            ? 'E-mail de recuperação'
            : 'Desativar senha de acesso'
        }
        subtitulo={
          modoModal === 'ativar'
            ? 'Escolha uma senha numérica de 4 a 6 dígitos'
            : modoModal === 'trocar'
            ? 'Informe a senha atual e escolha uma nova'
            : modoModal === 'email'
            ? 'Usado para enviar um código se você esquecer a senha'
            : 'Digite a senha atual para desativar o bloqueio'
        }
        asForm={true}
        onSubmit={handleConfirmar}
        tamanhoMaximo="max-w-sm"
        rodape={
          <ModalBotoesRodape
            textoCancelar="Cancelar"
            textoConfirmar={
              modoModal === 'ativar'
                ? 'Ativar senha'
                : modoModal === 'trocar'
                ? 'Salvar nova senha'
                : modoModal === 'email'
                ? 'Salvar e-mail'
                : 'Desativar'
            }
            textoSaving="Verificando..."
            onCancelar={fecharModal}
            salvando={salvando}
            corConfirmar={modoModal === 'desativar' ? 'vermelho' : 'azul'}
          />
        }
      >
        {modoModal === 'ativar' && (
          <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200 text-xs flex items-start gap-2 leading-relaxed">
            <AlertTriangle className="w-4 h-4 text-blue-600 dark:text-blue-400 flex-shrink-0 mt-0.5" />
            <span>
              Cadastre um e-mail abaixo para poder recuperar sua senha com um código de 6 números se esquecer. Suas contas e receitas não são apagadas.
              {!servicoEmailConfigurado && (
                <span className="block mt-1 text-blue-800/80 dark:text-blue-300/80">
                  O envio automático de e-mail depende de configuração do serviço de e-mail do aplicativo.
                </span>
              )}
            </span>
          </div>
        )}

        {erroModal && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs font-semibold">
            {erroModal}
          </div>
        )}

        {(modoModal === 'trocar' || modoModal === 'email' || modoModal === 'desativar') && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Senha atual *
            </label>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              required
              placeholder="Digite a senha atual"
              value={senhaAtual}
              onChange={(e) => setSenhaAtual(apenasDigitos(e.target.value))}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-mono tracking-widest text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        )}

        {(modoModal === 'ativar' || modoModal === 'trocar') && (
          <>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {modoModal === 'trocar' ? 'Nova senha (4 a 6 números) *' : 'Senha (4 a 6 números) *'}
              </label>
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={6}
                required
                placeholder="Ex: 1234"
                value={novaSenha}
                onChange={(e) => setNovaSenha(apenasDigitos(e.target.value))}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-mono tracking-widest text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Confirmar senha *
              </label>
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={6}
                required
                placeholder="Repita a senha"
                value={confirmarSenha}
                onChange={(e) => setConfirmarSenha(apenasDigitos(e.target.value))}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-mono tracking-widest text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </>
        )}

        {(modoModal === 'ativar' || modoModal === 'email') && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {modoModal === 'email' ? 'E-mail de recuperação *' : 'E-mail de recuperação'}
            </label>
            <input
              type="email"
              inputMode="email"
              autoComplete="email"
              required={modoModal === 'email'}
              placeholder="seuemail@exemplo.com"
              value={emailRecuperacao}
              onChange={(e) => setEmailRecuperacao(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <p className="text-[11px] text-slate-400 mt-1">
              Usado apenas se você precisar recuperar a senha.
            </p>
          </div>
        )}
      </ModalBase>
    </div>
  );
};
