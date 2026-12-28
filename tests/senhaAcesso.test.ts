import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import {
  STORAGE_KEY_PIN,
  STORAGE_KEY_RECUPERACAO,
  CODIGO_RECUPERACAO_VALIDADE_MS,
  URL_SERVICO_RECUPERACAO_SENHA,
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

  it('chama https://www.3facil.com/api/em-dia/recuperacao-senha sem chave de provedor e com validade de 10 minutos', async () => {
    expect(URL_SERVICO_RECUPERACAO_SENHA).toBe(
      'https://www.3facil.com/api/em-dia/recuperacao-senha'
    );
    expect(CODIGO_RECUPERACAO_VALIDADE_MS).toBe(10 * 60 * 1000);

    const storage = criarStorageEmMemoria();
    await ativarSenha('1234', { emailRecuperacao: 'dono@exemplo.com', storage });

    let urlChamada = '';
    let metodo = '';
    let headersChamados: Record<string, string> = {};
    let payload: any = null;

    const mockFetch = async (url: any, init?: any) => {
      urlChamada = String(url);
      metodo = init?.method || '';
      headersChamados = init?.headers || {};
      payload = JSON.parse(init?.body || '{}');
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const res = await solicitarCodigoRecuperacao({
      storage,
      fetchFn: mockFetch as typeof fetch,
    });

    expect(urlChamada).toBe('https://www.3facil.com/api/em-dia/recuperacao-senha');
    expect(metodo).toBe('POST');
    expect(headersChamados.Authorization).toBeUndefined();
    expect(payload.email).toBe('dono@exemplo.com');
    expect(/^\d{6}$/.test(payload.codigo)).toBe(true);
    expect(payload.expiraEmMinutos).toBe(10);
    expect(res.ok).toBe(true);
    expect(res.mensagem).toContain('do**@exemplo.com');
    expect(res.mensagem).toContain('10 minutos');
  });

  it('trata erro e limite de pedidos (429) do servidor com mensagens simples sem detalhes técnicos', async () => {
    const storage = criarStorageEmMemoria();
    await ativarSenha('1234', { emailRecuperacao: 'dono@exemplo.com', storage });

    const resLimite = await solicitarCodigoRecuperacao({
      storage,
      fetchFn: (async () => new Response('Too Many Requests', { status: 429 })) as typeof fetch,
    });
    expect(resLimite.ok).toBe(false);
    expect(resLimite.motivo).toBe('limite_atingido');
    expect(resLimite.mensagem).toContain('Aguarde alguns minutos');
    expect(resLimite.mensagem).not.toMatch(/429|HTTP|Too Many/i);
    expect(storage.getItem(STORAGE_KEY_RECUPERACAO)).toBeNull();
    expect((await verificarSenha('1234', storage)).valida).toBe(true);

    const resErro = await solicitarCodigoRecuperacao({
      storage,
      fetchFn: (async () => new Response('Internal Server Error', { status: 500 })) as typeof fetch,
    });
    expect(resErro.ok).toBe(false);
    expect(resErro.motivo).toBe('falha_envio');
    expect(resErro.mensagem).toContain('Não foi possível enviar o código agora');
    expect(resErro.mensagem).not.toMatch(/500|HTTP|Internal/i);
    expect(storage.getItem(STORAGE_KEY_RECUPERACAO)).toBeNull();
    expect((await verificarSenha('1234', storage)).valida).toBe(true);

    const resRede = await solicitarCodigoRecuperacao({
      storage,
      fetchFn: (async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch,
    });
    expect(resRede.ok).toBe(false);
    expect(resRede.motivo).toBe('falha_envio');
    expect(resRede.mensagem).not.toContain('ECONNREFUSED');
    expect((await verificarSenha('1234', storage)).valida).toBe(true);
  });

  it('recusa código errado ou vencido (>10 min) e redefine senha com código certo sem perder e-mail', async () => {
    const storage = criarStorageEmMemoria();
    const agoraMs = new Date('2026-12-28T12:00:00.000Z').getTime();
    await ativarSenha('1234', { emailRecuperacao: 'joao@exemplo.com', storage });

    let codigoEnviado = '';
    const mockFetch = async (_url: any, init?: any) => {
      codigoEnviado = JSON.parse(init.body).codigo;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const sol = await solicitarCodigoRecuperacao({
      storage,
      fetchFn: mockFetch as typeof fetch,
      agoraMs,
    });

    expect(sol.ok).toBe(true);
    expect(sol.emailMascarado).toBe('jo**@exemplo.com');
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

    // Código vencido (após 10 minutos) é recusado e não altera a senha existente
    const vencidoRes = await redefinirSenhaComCodigo(codigoEnviado, '9876', {
      storage,
      agoraMs: agoraMs + 10 * 60 * 1000 + 1000,
    });
    expect(vencidoRes.ok).toBe(false);
    expect(vencidoRes.mensagem).toContain('venceu');
    expect((await verificarSenha('1234', storage)).valida).toBe(true);

    // Solicita novo código e redefine com o código certo
    await solicitarCodigoRecuperacao({
      storage,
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

  it('expõe recuperação ligada ao 3facil.com sem depender de chave ou configuração de provedor de e-mail', () => {
    const util = fs.readFileSync(
      path.resolve(process.cwd(), 'src/utils/senhaAcesso.ts'),
      'utf-8'
    );
    expect(util).toContain('https://www.3facil.com/api/em-dia/recuperacao-senha');
    expect(util).not.toContain('VITE_RECOVERY_EMAIL_ENDPOINT');
    expect(util).not.toContain('isServicoEmailRecuperacaoConfigurado');

    const card = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/CardSenhaAcesso.tsx'),
      'utf-8'
    );
    expect(card).toContain('E-mail de recuperação');
    expect(card).toContain('10 minutos');
    expect(card).not.toContain('sem recuperação por e-mail');
    expect(card).not.toContain('não há como recuperar os dados protegidos');
    expect(card).not.toContain('isServicoEmailRecuperacaoConfigurado');
    expect(card).not.toContain('depende de configuração do serviço de e-mail');

    const tela = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/TelaBloqueioSenha.tsx'),
      'utf-8'
    );
    expect(tela).toContain('Esqueci minha senha');
    expect(tela).toContain('Enviar código para meu e-mail');
    expect(tela).toContain("setEtapaRecuperacao('codigo')");
    expect(tela).toContain('Redefinir senha e entrar');
  });
});
