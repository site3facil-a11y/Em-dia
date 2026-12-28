import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import {
  STORAGE_KEY_PIN,
  STORAGE_KEY_RECUPERACAO,
  CODIGO_RECUPERACAO_VALIDADE_MS,
  StorageLike,
  validarFormatoSenha,
  validarFormatoEmail,
  mascararEmail,
  ativarSenha,
  isSenhaAtiva,
  verificarSenha,
  trocarSenha,
  desativarSenha,
  atualizarEmailRecuperacao,
  solicitarCodigoRecuperacao,
  redefinirSenhaComCodigo,
  obterConfigSenha,
} from '../src/utils/senhaAcesso';

function criarStorageEmMemoria(): StorageLike {
  const mapa = new Map<string, string>();
  return {
    getItem: (k) => (mapa.has(k) ? mapa.get(k)! : null),
    setItem: (k, v) => {
      mapa.set(k, v);
    },
    removeItem: (k) => {
      mapa.delete(k);
    },
  };
}

describe('Senha de acesso local (PIN 4 a 6 dígitos)', () => {
  it('valida estritamente 4 a 6 dígitos numéricos', () => {
    expect(validarFormatoSenha('1234')).toBe(true);
    expect(validarFormatoSenha('12345')).toBe(true);
    expect(validarFormatoSenha('009988')).toBe(true);
    expect(validarFormatoSenha('123')).toBe(false);
    expect(validarFormatoSenha('1234567')).toBe(false);
    expect(validarFormatoSenha('12ab')).toBe(false);
    expect(validarFormatoSenha('')).toBe(false);
  });

  it('ativa senha protegida por hash PBKDF2 com salt e nunca salva em texto puro', async () => {
    const storage = criarStorageEmMemoria();
    expect(isSenhaAtiva(storage)).toBe(false);

    await ativarSenha('4826', { storage });
    expect(isSenhaAtiva(storage)).toBe(true);

    const salvoBruto = storage.getItem(STORAGE_KEY_PIN) || '';
    expect(salvoBruto).not.toContain('4826');

    const config = obterConfigSenha(storage);
    expect(config?.version).toBe(1);
    expect(config?.length).toBe(4);
    expect(config?.saltBase64.length).toBeGreaterThan(10);
    expect(config?.hashBase64.length).toBeGreaterThan(20);
  });

  it('recusa senha errada, libera com senha certa e nunca apaga configuração em erro', async () => {
    const storage = criarStorageEmMemoria();
    await ativarSenha('2580', { storage });

    const erro = await verificarSenha('1111', storage);
    expect(erro.valida).toBe(false);
    expect(isSenhaAtiva(storage)).toBe(true);

    const ok = await verificarSenha('2580', storage);
    expect(ok.valida).toBe(true);
  });

  it('exige senha atual para trocar e para desativar', async () => {
    const storage = criarStorageEmMemoria();
    await ativarSenha('1234', { storage });

    await expect(trocarSenha('9999', '567890', storage)).rejects.toThrow();
    expect((await verificarSenha('1234', storage)).valida).toBe(true);

    await trocarSenha('1234', '567890', storage);
    expect((await verificarSenha('1234', storage)).valida).toBe(false);
    expect((await verificarSenha('567890', storage)).valida).toBe(true);

    await expect(desativarSenha('0000', storage)).rejects.toThrow();
    expect(isSenhaAtiva(storage)).toBe(true);

    await desativarSenha('567890', storage);
    expect(isSenhaAtiva(storage)).toBe(false);
    expect((await verificarSenha('qualquer', storage)).valida).toBe(true);
  });

  it('aplica pausa temporária após 5 tentativas incorretas sem apagar dados', async () => {
    const storage = criarStorageEmMemoria();
    await ativarSenha('7410', { storage });

    for (let i = 0; i < 4; i++) {
      const r = await verificarSenha('0000', storage);
      expect(r.valida).toBe(false);
    }

    const quinta = await verificarSenha('0000', storage);
    expect(quinta.valida).toBe(false);
    expect(quinta.aguardarSegundos).toBeGreaterThan(0);
    expect(isSenhaAtiva(storage)).toBe(true);
  });

  it('valida e mascara e-mail de recuperação e preserva o e-mail ao trocar senha', async () => {
    expect(validarFormatoEmail('maria@exemplo.com')).toBe(true);
    expect(validarFormatoEmail('invalido')).toBe(false);
    expect(mascararEmail('maria@exemplo.com')).toBe('ma***@exemplo.com');

    const storage = criarStorageEmMemoria();
    await ativarSenha('1234', {
      emailRecuperacao: 'Maria@Exemplo.com',
      storage,
    });
    expect(obterConfigSenha(storage)?.emailRecuperacao).toBe('maria@exemplo.com');

    await trocarSenha('1234', '4321', storage);
    expect(obterConfigSenha(storage)?.emailRecuperacao).toBe('maria@exemplo.com');

    await atualizarEmailRecuperacao('4321', 'novo@exemplo.com', storage);
    expect(obterConfigSenha(storage)?.emailRecuperacao).toBe('novo@exemplo.com');
  });

  it('retorna aviso claro quando o serviço de e-mail ainda não está configurado', async () => {
    const storage = criarStorageEmMemoria();
    await ativarSenha('1234', { emailRecuperacao: 'dono@exemplo.com', storage });

    const res = await solicitarCodigoRecuperacao({ storage, endpoint: '' });
    expect(res.ok).toBe(false);
    expect(res.motivo).toBe('nao_configurado');
    expect(storage.getItem(STORAGE_KEY_RECUPERACAO)).toBeNull();
    expect((await verificarSenha('1234', storage)).valida).toBe(true);
  });

  it('envia código de 6 dígitos, recusa código errado/vencido e redefine senha com código certo sem perder e-mail', async () => {
    const storage = criarStorageEmMemoria();
    const agoraMs = new Date('2026-12-28T12:00:00.000Z').getTime();
    await ativarSenha('1234', { emailRecuperacao: 'joao@exemplo.com', storage });

    let codigoEnviado = '';
    let payloadRecebido: any = null;
    const mockFetch = async (_url: any, init?: any) => {
      payloadRecebido = JSON.parse(init.body);
      codigoEnviado = payloadRecebido.codigo;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const sol = await solicitarCodigoRecuperacao({
      storage,
      endpoint: 'https://exemplo.com/api/recuperar-senha',
      fetchFn: mockFetch as typeof fetch,
      agoraMs,
    });

    expect(sol.ok).toBe(true);
    expect(sol.emailMascarado).toBe('jo**@exemplo.com');
    expect(payloadRecebido.email).toBe('joao@exemplo.com');
    expect(/^\d{6}$/.test(codigoEnviado)).toBe(true);
    // Código nunca fica salvo em texto puro
    expect(storage.getItem(STORAGE_KEY_RECUPERACAO) || '').not.toContain(codigoEnviado);

    // Código errado é recusado e não altera a senha existente
    const codigoErrado = codigoEnviado === '000000' ? '111111' : '000000';
    const erroRes = await redefinirSenhaComCodigo(codigoErrado, '9876', {
      storage,
      agoraMs: agoraMs + 60_000,
    });
    expect(erroRes.ok).toBe(false);
    expect((await verificarSenha('1234', storage)).valida).toBe(true);

    // Código vencido é recusado e não altera a senha existente
    const vencidoRes = await redefinirSenhaComCodigo(codigoEnviado, '9876', {
      storage,
      agoraMs: agoraMs + CODIGO_RECUPERACAO_VALIDADE_MS + 1000,
    });
    expect(vencidoRes.ok).toBe(false);
    expect(vencidoRes.mensagem).toContain('venceu');
    expect((await verificarSenha('1234', storage)).valida).toBe(true);

    // Solicita novo código e redefine com o código certo
    await solicitarCodigoRecuperacao({
      storage,
      endpoint: 'https://exemplo.com/api/recuperar-senha',
      fetchFn: mockFetch as typeof fetch,
      agoraMs: agoraMs + 200_000,
    });

    const okRes = await redefinirSenhaComCodigo(codigoEnviado, '987654', {
      storage,
      agoraMs: agoraMs + 250_000,
    });
    expect(okRes.ok).toBe(true);
    expect((await verificarSenha('1234', storage)).valida).toBe(false);
    expect((await verificarSenha('987654', storage)).valida).toBe(true);
    expect(obterConfigSenha(storage)?.emailRecuperacao).toBe('joao@exemplo.com');
    expect(storage.getItem(STORAGE_KEY_RECUPERACAO)).toBeNull();
  });

  it('expõe recuperação por e-mail nos Ajustes e na tela de bloqueio sem o aviso antigo', () => {
    const card = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/CardSenhaAcesso.tsx'),
      'utf-8'
    );
    expect(card).toContain('E-mail de recuperação');
    expect(card).not.toContain('sem recuperação por e-mail');
    expect(card).not.toContain('não há como recuperar os dados protegidos');

    const tela = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/TelaBloqueioSenha.tsx'),
      'utf-8'
    );
    expect(tela).toContain('Esqueci minha senha');
    expect(tela).toContain('Enviar código para meu e-mail');
    expect(tela).toContain('Redefinir senha e entrar');
  });
});
