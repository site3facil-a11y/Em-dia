import { describe, it, expect } from 'vitest';
import {
  STORAGE_KEY_PIN,
  StorageLike,
  validarFormatoSenha,
  ativarSenha,
  isSenhaAtiva,
  verificarSenha,
  trocarSenha,
  desativarSenha,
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
});
