import React, { useState, useEffect, useCallback } from 'react';
import {
  Lock,
  Delete,
  Fingerprint,
  AlertCircle,
  Mail,
  ArrowLeft,
  CheckCircle2,
} from 'lucide-react';
import {
  verificarSenha,
  obterConfigSenha,
  obterBloqueioTemporarioRestanteSegundos,
  verificarBiometriaDisponivel,
  autenticarComBiometria,
  mascararEmail,
  solicitarCodigoRecuperacao,
  redefinirSenhaComCodigo,
  validarFormatoSenha,
} from '../utils/senhaAcesso';

interface TelaBloqueioSenhaProps {
  onDesbloquear: () => void;
}

type EtapaRecuperacao = 'fechado' | 'solicitar' | 'codigo';

export const TelaBloqueioSenha: React.FC<TelaBloqueioSenhaProps> = ({ onDesbloquear }) => {
  const config = obterConfigSenha();
  const tamanhoEsperado = config?.length || 4;
  const emailMascarado = config?.emailRecuperacao
    ? mascararEmail(config.emailRecuperacao)
    : null;

  const [pin, setPin] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [verificando, setVerificando] = useState(false);
  const [aguardarSegundos, setAguardarSegundos] = useState<number>(() =>
    obterBloqueioTemporarioRestanteSegundos()
  );
  const [biometriaDisponivel, setBiometriaDisponivel] = useState(false);

  // Estado da recuperação por e-mail
  const [etapaRecuperacao, setEtapaRecuperacao] = useState<EtapaRecuperacao>('fechado');
  const [codigo, setCodigo] = useState('');
  const [novaSenha, setNovaSenha] = useState('');
  const [confirmarNovaSenha, setConfirmarNovaSenha] = useState('');
  const [msgRecuperacao, setMsgRecuperacao] = useState<string | null>(null);
  const [erroRecuperacao, setErroRecuperacao] = useState<string | null>(null);
  const [processandoRecuperacao, setProcessandoRecuperacao] = useState(false);

  useEffect(() => {
    let ativo = true;
    if (config?.biometriaAtiva) {
      verificarBiometriaDisponivel().then((disp) => {
        if (ativo) setBiometriaDisponivel(disp);
      });
    }
    return () => {
      ativo = false;
    };
  }, [config?.biometriaAtiva]);

  useEffect(() => {
    if (aguardarSegundos <= 0) return;
    const timer = setInterval(() => {
      const rest = obterBloqueioTemporarioRestanteSegundos();
      setAguardarSegundos(rest);
      if (rest <= 0) {
        setErro(null);
      }
    }, 500);
    return () => clearInterval(timer);
  }, [aguardarSegundos]);

  const tentarDesbloquear = useCallback(
    async (senhaDigitada: string) => {
      if (verificando || aguardarSegundos > 0) return;
      if (senhaDigitada.length < 4) {
        setErro('Digite sua senha de 4 a 6 números.');
        return;
      }

      setVerificando(true);
      setErro(null);
      try {
        const res = await verificarSenha(senhaDigitada);
        if (res.valida) {
          setPin('');
          onDesbloquear();
        } else {
          setPin('');
          if (res.aguardarSegundos && res.aguardarSegundos > 0) {
            setAguardarSegundos(res.aguardarSegundos);
          }
          setErro(res.mensagem || 'Senha incorreta. Tente novamente.');
        }
      } catch {
        setPin('');
        setErro('Não foi possível conferir a senha. Tente novamente.');
      } finally {
        setVerificando(false);
      }
    },
    [verificando, aguardarSegundos, onDesbloquear]
  );

  const handleDigito = (digito: string) => {
    if (etapaRecuperacao !== 'fechado') return;
    if (verificando || aguardarSegundos > 0) return;
    if (pin.length >= 6) return;
    const proximo = pin + digito;
    setPin(proximo);
    setErro(null);

    if (proximo.length === tamanhoEsperado) {
      tentarDesbloquear(proximo);
    }
  };

  const handleApagar = () => {
    if (etapaRecuperacao !== 'fechado' || verificando) return;
    setPin((prev) => prev.slice(0, -1));
    setErro(null);
  };

  const handleBiometria = async () => {
    if (!biometriaDisponivel || verificando) return;
    setErro(null);
    const ok = await autenticarComBiometria();
    if (ok) {
      onDesbloquear();
    } else {
      setErro('Não foi possível validar a biometria. Use sua senha numérica.');
    }
  };

  const abrirRecuperacao = () => {
    setErro(null);
    setErroRecuperacao(null);
    setMsgRecuperacao(null);
    setCodigo('');
    setNovaSenha('');
    setConfirmarNovaSenha('');
    setEtapaRecuperacao('solicitar');
  };

  const voltarParaSenha = () => {
    setEtapaRecuperacao('fechado');
    setErroRecuperacao(null);
    setMsgRecuperacao(null);
    setCodigo('');
    setNovaSenha('');
    setConfirmarNovaSenha('');
  };

  const handleEnviarCodigo = async () => {
    setProcessandoRecuperacao(true);
    setErroRecuperacao(null);
    setMsgRecuperacao(null);
    try {
      const res = await solicitarCodigoRecuperacao();
      if (res.ok) {
        setMsgRecuperacao(res.mensagem);
        setEtapaRecuperacao('codigo');
      } else {
        setErroRecuperacao(res.mensagem);
      }
    } catch {
      setErroRecuperacao(
        'Não foi possível enviar o código agora. Seus dados continuam salvos.'
      );
    } finally {
      setProcessandoRecuperacao(false);
    }
  };

  const handleRedefinirSenha = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroRecuperacao(null);

    if (!validarFormatoSenha(novaSenha)) {
      setErroRecuperacao('A nova senha deve ter de 4 a 6 números.');
      return;
    }
    if (novaSenha !== confirmarNovaSenha) {
      setErroRecuperacao('As duas senhas novas não são iguais.');
      return;
    }

    setProcessandoRecuperacao(true);
    try {
      const res = await redefinirSenhaComCodigo(codigo, novaSenha);
      if (res.ok) {
        setPin('');
        onDesbloquear();
      } else {
        setErroRecuperacao(res.mensagem);
      }
    } catch {
      setErroRecuperacao(
        'Não foi possível redefinir a senha agora. Nenhum dado foi alterado.'
      );
    } finally {
      setProcessandoRecuperacao(false);
    }
  };

  // Suporte a teclado físico (computador) apenas na tela do PIN
  useEffect(() => {
    if (etapaRecuperacao !== 'fechado') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        handleDigito(e.key);
      } else if (e.key === 'Backspace') {
        handleApagar();
      } else if (e.key === 'Enter' && pin.length >= 4) {
        tentarDesbloquear(pin);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const totalBolinhas = Math.max(tamanhoEsperado, pin.length);

  return (
    <div
      style={{
        paddingTop: 'max(env(safe-area-inset-top, 0px), var(--safe-area-inset-top, 0px), 24px)',
        paddingBottom: 'max(env(safe-area-inset-bottom, 0px), var(--safe-area-inset-bottom, 0px), 24px)',
      }}
      className="fixed inset-0 z-[9990] flex flex-col items-center justify-center bg-gradient-to-br from-[#1E3A8A] to-[#1E1B4B] text-white px-6 select-none overflow-y-auto"
    >
      {etapaRecuperacao === 'fechado' ? (
        <div className="w-full max-w-xs flex flex-col items-center space-y-5">
          <div className="flex flex-col items-center text-center space-y-2">
            <div className="w-16 h-16 rounded-3xl bg-white/10 border border-white/20 flex items-center justify-center shadow-lg">
              <Lock className="w-8 h-8 text-sky-200" />
            </div>
            <h1 className="text-xl font-extrabold tracking-tight text-white">Em Dia</h1>
            <p className="text-xs text-sky-200/90">
              Digite sua senha para acessar suas contas e receitas
            </p>
          </div>

          {/* Indicador visual dos dígitos */}
          <div className="flex items-center justify-center gap-3 py-1" aria-label={`${pin.length} dígitos informados`}>
            {Array.from({ length: totalBolinhas }).map((_, i) => (
              <span
                key={i}
                className={`w-3.5 h-3.5 rounded-full transition-all duration-150 ${
                  i < pin.length
                    ? 'bg-white scale-110 shadow-sm'
                    : 'bg-white/20 border border-white/40'
                }`}
              />
            ))}
          </div>

          {/* Mensagem de erro ou espera */}
          <div className="min-h-[20px] flex items-center justify-center">
            {erro && (
              <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-200 text-center">
                <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                <span>{erro}</span>
              </div>
            )}
            {!erro && aguardarSegundos > 0 && (
              <span className="text-xs font-semibold text-amber-200">
                Aguarde {aguardarSegundos}s para tentar novamente.
              </span>
            )}
          </div>

          {/* Teclado Numérico Simples */}
          <div className="grid grid-cols-3 gap-3 w-full">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digito) => (
              <button
                key={digito}
                type="button"
                onClick={() => handleDigito(digito)}
                disabled={verificando || aguardarSegundos > 0}
                className="h-14 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 text-xl font-bold text-white border border-white/10 transition-all cursor-pointer disabled:opacity-40"
              >
                {digito}
              </button>
            ))}

            {/* Botão Biometria (somente se disponível e ativa) */}
            <button
              type="button"
              onClick={handleBiometria}
              disabled={!biometriaDisponivel || verificando}
              aria-label="Usar biometria"
              className={`h-14 rounded-2xl flex items-center justify-center transition-all ${
                biometriaDisponivel
                  ? 'bg-white/10 hover:bg-white/20 active:scale-95 text-sky-200 border border-white/10 cursor-pointer'
                  : 'opacity-0 pointer-events-none'
              }`}
            >
              <Fingerprint className="w-6 h-6" />
            </button>

            <button
              type="button"
              onClick={() => handleDigito('0')}
              disabled={verificando || aguardarSegundos > 0}
              className="h-14 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 text-xl font-bold text-white border border-white/10 transition-all cursor-pointer disabled:opacity-40"
            >
              0
            </button>

            <button
              type="button"
              onClick={handleApagar}
              disabled={verificando || pin.length === 0}
              aria-label="Apagar último dígito"
              className="h-14 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 text-white border border-white/10 flex items-center justify-center transition-all cursor-pointer disabled:opacity-40"
            >
              <Delete className="w-6 h-6" />
            </button>
          </div>

          {/* Botão confirmar para quando a pessoa quer enviar manualmente */}
          <button
            type="button"
            onClick={() => tentarDesbloquear(pin)}
            disabled={verificando || aguardarSegundos > 0 || pin.length < 4}
            className="w-full h-11 rounded-2xl bg-white text-blue-950 font-bold text-sm shadow-md hover:bg-sky-50 active:scale-98 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {verificando ? 'Conferindo...' : 'Entrar'}
          </button>

          {/* Recuperação por e-mail */}
          <button
            type="button"
            onClick={abrirRecuperacao}
            className="text-xs font-semibold text-sky-200/90 hover:text-white underline underline-offset-4 py-1 transition-colors cursor-pointer"
          >
            Esqueci minha senha
          </button>
        </div>
      ) : (
        <div className="w-full max-w-xs flex flex-col space-y-5 bg-white/10 border border-white/20 rounded-3xl p-5 backdrop-blur-sm select-text">
          <div className="flex flex-col items-center text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center">
              <Mail className="w-6 h-6 text-sky-200" />
            </div>
            <h2 className="text-lg font-extrabold text-white">Recuperar senha</h2>
            <p className="text-xs text-sky-100/90 leading-relaxed">
              {!emailMascarado
                ? 'Nenhum e-mail de recuperação foi cadastrado para esta senha.'
                : etapaRecuperacao === 'solicitar'
                ? `Enviaremos um código de 6 números para ${emailMascarado}.`
                : 'Digite o código recebido e escolha uma nova senha. Suas contas e receitas continuam salvas.'}
            </p>
          </div>

          {msgRecuperacao && (
            <div className="p-3 rounded-xl bg-emerald-500/20 border border-emerald-300/40 text-emerald-100 text-xs font-semibold flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>{msgRecuperacao}</span>
            </div>
          )}

          {erroRecuperacao && (
            <div className="p-3 rounded-xl bg-rose-500/25 border border-rose-300/40 text-rose-100 text-xs font-semibold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>{erroRecuperacao}</span>
            </div>
          )}

          {etapaRecuperacao === 'solicitar' && emailMascarado && (
            <button
              type="button"
              onClick={handleEnviarCodigo}
              disabled={processandoRecuperacao}
              className="w-full h-11 rounded-2xl bg-white text-blue-950 font-bold text-sm shadow-md hover:bg-sky-50 active:scale-98 transition-all cursor-pointer disabled:opacity-50"
            >
              {processandoRecuperacao ? 'Enviando...' : 'Enviar código para meu e-mail'}
            </button>
          )}

          {etapaRecuperacao === 'codigo' && (
            <form onSubmit={handleRedefinirSenha} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-sky-100 mb-1">
                  Código de 6 números
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  placeholder="000000"
                  value={codigo}
                  onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="w-full rounded-xl bg-white/15 border border-white/25 px-3.5 py-2.5 text-center font-mono text-base tracking-[0.35em] text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-sky-300"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-sky-100 mb-1">
                  Nova senha (4 a 6 números)
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  placeholder="Ex: 1234"
                  value={novaSenha}
                  onChange={(e) => setNovaSenha(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="w-full rounded-xl bg-white/15 border border-white/25 px-3.5 py-2.5 text-center font-mono text-sm tracking-widest text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-sky-300"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-sky-100 mb-1">
                  Confirmar nova senha
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  placeholder="Repita a nova senha"
                  value={confirmarNovaSenha}
                  onChange={(e) =>
                    setConfirmarNovaSenha(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  className="w-full rounded-xl bg-white/15 border border-white/25 px-3.5 py-2.5 text-center font-mono text-sm tracking-widest text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-sky-300"
                />
              </div>

              <button
                type="submit"
                disabled={processandoRecuperacao}
                className="w-full h-11 rounded-2xl bg-white text-blue-950 font-bold text-sm shadow-md hover:bg-sky-50 active:scale-98 transition-all cursor-pointer disabled:opacity-50"
              >
                {processandoRecuperacao ? 'Validando...' : 'Redefinir senha e entrar'}
              </button>
            </form>
          )}

          <button
            type="button"
            onClick={voltarParaSenha}
            disabled={processandoRecuperacao}
            className="w-full py-2 rounded-xl text-xs font-semibold text-sky-100/90 hover:text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Voltar</span>
          </button>
        </div>
      )}
    </div>
  );
};
